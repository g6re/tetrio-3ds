/*
 * tetrio-3ds native host.
 *
 * Runs the JS app (romfs:/app.js, bundled from js/) inside QuickJS and exposes a small
 * native API as the global `N3DS`:
 *   graphics (citro2d), input (passed to __frame), non-blocking TCP/TLS sockets (mbedTLS),
 *   AES-128-CBC + random bytes, SD-card files, the system software keyboard.
 *
 * Main loop: each vsync we call the JS global `__frame(down, held, up, tx, ty, touching, cx, cy)`
 * between C3D_FrameBegin/End, then drain the QuickJS job queue (promises).
 */
#include <3ds.h>
#include <citro2d.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <errno.h>
#include <fcntl.h>
#include <malloc.h>
#include <unistd.h>
#include <poll.h>
#include <netdb.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <netinet/in.h>
#include <arpa/inet.h>

#include <mbedtls/ssl.h>
#include <mbedtls/ctr_drbg.h>
#include <mbedtls/x509_crt.h>
#include <mbedtls/aes.h>
#include <mbedtls/error.h>
#include <mbedtls/net_sockets.h>

#include "quickjs.h"

/* Bigger main-thread stack: QuickJS parsing/compiling is recursive. */
u32 __stacksize__ = 1024 * 1024;
/* Leave most memory for the regular heap (QuickJS); citro2d needs only a few MB linear. */
u32 __ctru_linear_heap_size = 12 * 1024 * 1024;

#define APP_DIR "sdmc:/3ds/tetrio3ds"

static JSRuntime *g_rt;
static JSContext *g_ctx;
static C3D_RenderTarget *g_targets[2];
static C2D_TextBuf g_textbuf;
static int g_exit = 0;
static char g_crash[4096];
static int g_crashed = 0;
static FILE *g_log;

/* ------------------------------------------------------------------ */
/* logging / crash                                                     */
/* ------------------------------------------------------------------ */

static void log_line(const char *s) {
	if (!g_log) g_log = fopen(APP_DIR "/log.txt", "w");
	if (g_log) { fputs(s, g_log); fputc('\n', g_log); fflush(g_log); }
	fprintf(stderr, "%s\n", s); /* shows in emulators' log */
}

static void dump_exception(JSContext *ctx) {
	JSValue ex = JS_GetException(ctx);
	const char *msg = JS_ToCString(ctx, ex);
	char buf[sizeof(g_crash)];
	snprintf(buf, sizeof(buf), "%s", msg ? msg : "(unknown exception)");
	if (msg) JS_FreeCString(ctx, msg);
	if (JS_IsObject(ex)) {
		JSValue st = JS_GetPropertyStr(ctx, ex, "stack");
		if (!JS_IsUndefined(st)) {
			const char *s = JS_ToCString(ctx, st);
			if (s) {
				size_t l = strlen(buf);
				snprintf(buf + l, sizeof(buf) - l, "\n%s", s);
				JS_FreeCString(ctx, s);
			}
		}
		JS_FreeValue(ctx, st);
	}
	JS_FreeValue(ctx, ex);
	log_line(buf);
	if (!g_crashed) { g_crashed = 1; snprintf(g_crash, sizeof(g_crash), "%s", buf); }
}

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

static uint8_t *get_bytes(JSContext *ctx, JSValueConst v, size_t *len) {
	size_t sz = 0;
	uint8_t *p = JS_GetArrayBuffer(ctx, &sz, v);
	if (p) { *len = sz; return p; }
	JS_FreeValue(ctx, JS_GetException(ctx));
	size_t off = 0, blen = 0, bpe = 0;
	JSValue ab = JS_GetTypedArrayBuffer(ctx, v, &off, &blen, &bpe);
	if (JS_IsException(ab)) return NULL;
	p = JS_GetArrayBuffer(ctx, &sz, ab);
	JS_FreeValue(ctx, ab); /* the typed array keeps the buffer alive */
	if (!p) return NULL;
	*len = blen;
	return p + off;
}

static u32 to_color(JSContext *ctx, JSValueConst v) {
	int64_t c = 0;
	JS_ToInt64(ctx, &c, v);
	uint32_t rgba = (uint32_t)c;
	return C2D_Color32((rgba >> 24) & 0xff, (rgba >> 16) & 0xff, (rgba >> 8) & 0xff, rgba & 0xff);
}

static double arg_f(JSContext *ctx, int argc, JSValueConst *argv, int i, double def) {
	double d = def;
	if (i < argc && !JS_IsUndefined(argv[i])) JS_ToFloat64(ctx, &d, argv[i]);
	return d;
}

/* ------------------------------------------------------------------ */
/* graphics                                                            */
/* ------------------------------------------------------------------ */

static JSValue js_screen(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	int s = (int)arg_f(ctx, argc, argv, 0, 0);
	C2D_SceneBegin(g_targets[s ? 1 : 0]);
	return JS_UNDEFINED;
}

static JSValue js_clear(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	int s = (int)arg_f(ctx, argc, argv, 0, 0);
	C2D_TargetClear(g_targets[s ? 1 : 0], argc > 1 ? to_color(ctx, argv[1]) : C2D_Color32(0, 0, 0, 255));
	return JS_UNDEFINED;
}

static JSValue js_rect(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	float x = arg_f(ctx, argc, argv, 0, 0), y = arg_f(ctx, argc, argv, 1, 0);
	float w = arg_f(ctx, argc, argv, 2, 0), h = arg_f(ctx, argc, argv, 3, 0);
	C2D_DrawRectSolid(x, y, 0.5f, w, h, to_color(ctx, argv[4]));
	return JS_UNDEFINED;
}

/* rects(Int32Array [x,y,w,h,rgba]*n) — batched for boards. */
static JSValue js_rects(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	size_t len = 0;
	int32_t *p = (int32_t *)get_bytes(ctx, argv[0], &len);
	if (!p) return JS_ThrowTypeError(ctx, "rects: expected Int32Array");
	int n = (int)(argc > 1 ? arg_f(ctx, argc, argv, 1, 0) : (len / 20));
	if ((size_t)n * 20 > len) n = len / 20;
	for (int i = 0; i < n; i++) {
		int32_t *r = p + i * 5;
		uint32_t c = (uint32_t)r[4];
		C2D_DrawRectSolid(r[0], r[1], 0.5f, r[2], r[3], C2D_Color32((c >> 24) & 0xff, (c >> 16) & 0xff, (c >> 8) & 0xff, c & 0xff));
	}
	return JS_UNDEFINED;
}

/* gradient rect: rect4(x,y,w,h, topColor, bottomColor) */
static JSValue js_rectv(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	float x = arg_f(ctx, argc, argv, 0, 0), y = arg_f(ctx, argc, argv, 1, 0);
	float w = arg_f(ctx, argc, argv, 2, 0), h = arg_f(ctx, argc, argv, 3, 0);
	u32 a = to_color(ctx, argv[4]), b = to_color(ctx, argv[5]);
	C2D_DrawRectangle(x, y, 0.5f, w, h, a, a, b, b);
	return JS_UNDEFINED;
}

/* --- rounded rect with vertical gradient (no overlapping geometry, so translucent glass blends correctly) --- */
static uint32_t rgba_arg(JSContext *ctx, JSValueConst v) {
	int64_t c = 0;
	JS_ToInt64(ctx, &c, v);
	return (uint32_t)c;
}
static u32 rgba_lerp(uint32_t a, uint32_t b, float t) {
	if (t < 0) t = 0;
	if (t > 1) t = 1;
	int ch[4];
	for (int i = 0; i < 4; i++) {
		int ca = (a >> (24 - 8 * i)) & 0xff, cb = (b >> (24 - 8 * i)) & 0xff;
		ch[i] = ca + (int)((cb - ca) * t + 0.5f);
	}
	return C2D_Color32(ch[0], ch[1], ch[2], ch[3]);
}

#define RR_SEG 5
/* roundRect(x, y, w, h, radius, topRGBA, bottomRGBA) */
static JSValue js_roundrect(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	float x = arg_f(ctx, argc, argv, 0, 0), y = arg_f(ctx, argc, argv, 1, 0);
	float w = arg_f(ctx, argc, argv, 2, 0), h = arg_f(ctx, argc, argv, 3, 0);
	float r = arg_f(ctx, argc, argv, 4, 4);
	uint32_t top = rgba_arg(ctx, argv[5]);
	uint32_t bot = argc > 6 ? rgba_arg(ctx, argv[6]) : top;
	if (w <= 0 || h <= 0) return JS_UNDEFINED;
	if (r > w / 2) r = w / 2;
	if (r > h / 2) r = h / 2;
	if (r < 0.5f) {
		C2D_DrawRectangle(x, y, 0.5f, w, h, rgba_lerp(top, bot, 0), rgba_lerp(top, bot, 0), rgba_lerp(top, bot, 1), rgba_lerp(top, bot, 1));
		return JS_UNDEFINED;
	}
#define CY(yy) rgba_lerp(top, bot, ((yy) - y) / h)
	/* middle band (full width) */
	C2D_DrawRectangle(x, y + r, 0.5f, w, h - 2 * r, CY(y + r), CY(y + r), CY(y + h - r), CY(y + h - r));
	/* top + bottom bands between corners */
	C2D_DrawRectangle(x + r, y, 0.5f, w - 2 * r, r, CY(y), CY(y), CY(y + r), CY(y + r));
	C2D_DrawRectangle(x + r, y + h - r, 0.5f, w - 2 * r, r, CY(y + h - r), CY(y + h - r), CY(y + h), CY(y + h));
	/* corners as triangle fans */
	const float cxs[4] = { x + r, x + w - r, x + w - r, x + r };
	const float cys[4] = { y + r, y + r, y + h - r, y + h - r };
	const float a0[4] = { 3.14159265f, 4.71238898f, 0.0f, 1.57079633f };
	for (int k = 0; k < 4; k++) {
		u32 cc = CY(cys[k]);
		for (int s = 0; s < RR_SEG; s++) {
			float t0 = a0[k] + (1.57079633f * s) / RR_SEG, t1 = a0[k] + (1.57079633f * (s + 1)) / RR_SEG;
			float x0 = cxs[k] + cosf(t0) * r, y0 = cys[k] + sinf(t0) * r;
			float x1 = cxs[k] + cosf(t1) * r, y1 = cys[k] + sinf(t1) * r;
			C2D_DrawTriangle(cxs[k], cys[k], cc, x0, y0, CY(y0), x1, y1, CY(y1), 0.5f);
		}
	}
#undef CY
	return JS_UNDEFINED;
}

/* --- sprites from romfs:/gfx/sprites.t3x --- */
static C2D_SpriteSheet g_sheet;

/* image(index, x, y, scaleX=1, scaleY=scaleX, alpha=1) */
static JSValue js_image(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	if (!g_sheet) return JS_UNDEFINED;
	int id = (int)arg_f(ctx, argc, argv, 0, 0);
	if (id < 0 || (size_t)id >= C2D_SpriteSheetCount(g_sheet)) return JS_UNDEFINED;
	float x = arg_f(ctx, argc, argv, 1, 0), y = arg_f(ctx, argc, argv, 2, 0);
	float sx = arg_f(ctx, argc, argv, 3, 1);
	float sy = arg_f(ctx, argc, argv, 4, sx);
	float alpha = arg_f(ctx, argc, argv, 5, 1);
	C2D_Image img = C2D_SpriteSheetGetImage(g_sheet, id);
	if (alpha < 0.999f) {
		C2D_ImageTint tint;
		C2D_AlphaImageTint(&tint, alpha);
		C2D_DrawImageAt(img, x, y, 0.5f, &tint, sx, sy);
	} else {
		C2D_DrawImageAt(img, x, y, 0.5f, NULL, sx, sy);
	}
	return JS_UNDEFINED;
}

static JSValue js_image_size(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	JSValue arr = JS_NewArray(ctx);
	int id = (int)arg_f(ctx, argc, argv, 0, 0);
	int w = 0, h = 0;
	if (g_sheet && id >= 0 && (size_t)id < C2D_SpriteSheetCount(g_sheet)) {
		C2D_Image img = C2D_SpriteSheetGetImage(g_sheet, id);
		w = img.subtex->width;
		h = img.subtex->height;
	}
	JS_SetPropertyUint32(ctx, arr, 0, JS_NewInt32(ctx, w));
	JS_SetPropertyUint32(ctx, arr, 1, JS_NewInt32(ctx, h));
	return arr;
}

static JSValue js_circle(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	float x = arg_f(ctx, argc, argv, 0, 0), y = arg_f(ctx, argc, argv, 1, 0), r = arg_f(ctx, argc, argv, 2, 1);
	C2D_DrawCircleSolid(x, y, 0.5f, r, to_color(ctx, argv[3]));
	return JS_UNDEFINED;
}

/* Parsed-text cache: C2D_TextParse is expensive on the ARM11, and UI strings rarely change
 * between frames, so each distinct string is parsed once into a persistent glyph buffer.
 * When the buffer or table fills up, everything is dropped and rebuilt (safe mid-frame:
 * C2D_DrawText emits its quads immediately). */
#define TEXT_BUF_GLYPHS 16384
#define TEXT_CACHE_SIZE 1024
typedef struct { uint32_t hash; char *str; C2D_Text t; } TextEntry;
static TextEntry g_tcache[TEXT_CACHE_SIZE];
static int g_tcache_n = 0;

static void text_cache_reset(void) {
	for (int i = 0; i < TEXT_CACHE_SIZE; i++) { free(g_tcache[i].str); g_tcache[i].str = NULL; }
	g_tcache_n = 0;
	C2D_TextBufClear(g_textbuf);
}

static int parse_text(JSContext *ctx, JSValueConst v, C2D_Text *t) {
	size_t len = 0;
	const char *s = JS_ToCStringLen(ctx, &len, v);
	if (!s) return 0;
	uint32_t h = 2166136261u;
	for (size_t i = 0; i < len; i++) { h ^= (uint8_t)s[i]; h *= 16777619u; }
	uint32_t slot = h % TEXT_CACHE_SIZE;
	for (int probe = 0; probe < 16; probe++) {
		TextEntry *e = &g_tcache[(slot + probe) % TEXT_CACHE_SIZE];
		if (!e->str) break;
		if (e->hash == h && strcmp(e->str, s) == 0) { *t = e->t; JS_FreeCString(ctx, s); return 1; }
	}
	if (g_tcache_n >= TEXT_CACHE_SIZE * 3 / 4 || C2D_TextBufGetNumGlyphs(g_textbuf) + len + 8 > TEXT_BUF_GLYPHS) text_cache_reset();
	C2D_TextParse(t, g_textbuf, s);
	C2D_TextOptimize(t);
	for (int probe = 0; probe < 16; probe++) {
		TextEntry *e = &g_tcache[(slot + probe) % TEXT_CACHE_SIZE];
		if (e->str) continue;
		e->hash = h; e->str = strdup(s); e->t = *t;
		g_tcache_n++;
		break;
	}
	JS_FreeCString(ctx, s);
	return 1;
}

/* text(str, x, y, scale, rgba, align[0 left|1 center|2 right], maxWidth?) */
static JSValue js_text(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	C2D_Text t;
	if (!parse_text(ctx, argv[0], &t)) return JS_UNDEFINED;
	float x = arg_f(ctx, argc, argv, 1, 0), y = arg_f(ctx, argc, argv, 2, 0);
	float sc = arg_f(ctx, argc, argv, 3, 0.5);
	u32 col = argc > 4 ? to_color(ctx, argv[4]) : C2D_Color32(255, 255, 255, 255);
	int align = (int)arg_f(ctx, argc, argv, 5, 0);
	u32 flags = C2D_WithColor;
	if (align == 1) flags |= C2D_AlignCenter;
	else if (align == 2) flags |= C2D_AlignRight;
	float maxw = arg_f(ctx, argc, argv, 6, 0);
	if (maxw > 0) {
		flags |= C2D_WordWrap;
		C2D_DrawText(&t, flags, x, y, 0.5f, sc, sc, col, maxw);
	} else {
		C2D_DrawText(&t, flags, x, y, 0.5f, sc, sc, col);
	}
	return JS_UNDEFINED;
}

static JSValue js_text_width(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	C2D_Text t;
	if (!parse_text(ctx, argv[0], &t)) return JS_NewFloat64(ctx, 0);
	float sc = arg_f(ctx, argc, argv, 1, 0.5);
	float w = 0, h = 0;
	C2D_TextGetDimensions(&t, sc, sc, &w, &h);
	return JS_NewFloat64(ctx, w);
}

/* ------------------------------------------------------------------ */
/* misc                                                                */
/* ------------------------------------------------------------------ */

static JSValue js_now(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	return JS_NewFloat64(ctx, (double)svcGetSystemTick() / (double)SYSCLOCK_ARM11 * 1000.0);
}

static JSValue js_log(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	const char *s = JS_ToCString(ctx, argv[0]);
	if (s) { log_line(s); JS_FreeCString(ctx, s); }
	return JS_UNDEFINED;
}

static JSValue js_exit(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	g_exit = 1;
	return JS_UNDEFINED;
}

static JSValue js_wifi(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	u32 st = 0;
	if (R_FAILED(ACU_GetWifiStatus(&st))) st = 0;
	return JS_NewInt32(ctx, (int)st);
}

/* systemLanguage() -> CFG_Language (1 = English, 5 = Spanish, ...) */
static JSValue js_system_language(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	u8 lang = CFG_LANGUAGE_EN;
	if (R_FAILED(CFGU_GetSystemLanguage(&lang))) lang = CFG_LANGUAGE_EN;
	return JS_NewInt32(ctx, lang);
}

static JSValue js_random(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	int n = (int)arg_f(ctx, argc, argv, 0, 16);
	if (n <= 0 || n > 4096) return JS_ThrowRangeError(ctx, "random: bad size");
	uint8_t buf[4096];
	if (R_FAILED(PS_GenerateRandomBytes(buf, n))) {
		for (int i = 0; i < n; i++) buf[i] = rand() & 0xff;
	}
	return JS_NewArrayBufferCopy(ctx, buf, n);
}

/* aesCbcEncrypt(key16, iv16, data) -> ArrayBuffer (PKCS#7 padded) */
static JSValue js_aes_cbc(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	size_t kl = 0, il = 0, dl = 0;
	uint8_t *k = get_bytes(ctx, argv[0], &kl);
	uint8_t *iv = get_bytes(ctx, argv[1], &il);
	uint8_t *d = get_bytes(ctx, argv[2], &dl);
	if (!k || !iv || !d || (kl != 16 && kl != 24 && kl != 32) || il != 16) return JS_ThrowTypeError(ctx, "aesCbcEncrypt: bad args");
	size_t pad = 16 - (dl % 16);
	size_t out_len = dl + pad;
	uint8_t *in = malloc(out_len), *out = malloc(out_len);
	memcpy(in, d, dl);
	memset(in + dl, (int)pad, pad);
	uint8_t ivc[16];
	memcpy(ivc, iv, 16);
	mbedtls_aes_context aes;
	mbedtls_aes_init(&aes);
	mbedtls_aes_setkey_enc(&aes, k, kl * 8);
	mbedtls_aes_crypt_cbc(&aes, MBEDTLS_AES_ENCRYPT, out_len, ivc, in, out);
	mbedtls_aes_free(&aes);
	JSValue r = JS_NewArrayBufferCopy(ctx, out, out_len);
	free(in); free(out);
	return r;
}

/* ------------------------------------------------------------------ */
/* files                                                               */
/* ------------------------------------------------------------------ */

static void mkdirs(const char *path) {
	char tmp[512];
	snprintf(tmp, sizeof(tmp), "%s", path);
	for (char *p = tmp + 6; *p; p++) {
		if (*p == '/') { *p = 0; mkdir(tmp, 0777); *p = '/'; }
	}
	mkdir(tmp, 0777);
}

static JSValue js_read_file(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	const char *path = JS_ToCString(ctx, argv[0]);
	if (!path) return JS_NULL;
	FILE *f = fopen(path, "rb");
	JS_FreeCString(ctx, path);
	if (!f) return JS_NULL;
	fseek(f, 0, SEEK_END);
	long n = ftell(f);
	fseek(f, 0, SEEK_SET);
	char *buf = malloc(n + 1);
	size_t got = fread(buf, 1, n, f);
	fclose(f);
	buf[got] = 0;
	JSValue r = JS_NewStringLen(ctx, buf, got);
	free(buf);
	return r;
}

static JSValue js_write_file(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	const char *path = JS_ToCString(ctx, argv[0]);
	size_t len = 0;
	const char *data = JS_ToCStringLen(ctx, &len, argv[1]);
	int ok = 0;
	if (path && data) {
		char dir[512];
		snprintf(dir, sizeof(dir), "%s", path);
		char *slash = strrchr(dir, '/');
		if (slash) { *slash = 0; mkdirs(dir); }
		char tmp[520];
		snprintf(tmp, sizeof(tmp), "%s.tmp", path);
		FILE *f = fopen(tmp, "wb");
		if (f) {
			ok = fwrite(data, 1, len, f) == len;
			fclose(f);
			if (ok) { remove(path); ok = rename(tmp, path) == 0; }
		}
	}
	if (path) JS_FreeCString(ctx, path);
	if (data) JS_FreeCString(ctx, data);
	return JS_NewBool(ctx, ok);
}

/* ------------------------------------------------------------------ */
/* software keyboard (runs after the frame, result -> __kbdResult)     */
/* ------------------------------------------------------------------ */

static struct {
	int pending;
	char hint[128];
	char initial[256];
	int password;
	int maxlen;
} g_kbd;

/* keyboard(hint, initial, password, maxLength) — async; result delivered to __kbdResult(text|null) */
static JSValue js_keyboard(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	const char *h = argc > 0 ? JS_ToCString(ctx, argv[0]) : NULL;
	const char *i = argc > 1 ? JS_ToCString(ctx, argv[1]) : NULL;
	snprintf(g_kbd.hint, sizeof(g_kbd.hint), "%s", h ? h : "");
	snprintf(g_kbd.initial, sizeof(g_kbd.initial), "%s", i ? i : "");
	if (h) JS_FreeCString(ctx, h);
	if (i) JS_FreeCString(ctx, i);
	g_kbd.password = argc > 2 && JS_ToBool(ctx, argv[2]);
	g_kbd.maxlen = (int)arg_f(ctx, argc, argv, 3, 100);
	if (g_kbd.maxlen < 1 || g_kbd.maxlen > 250) g_kbd.maxlen = 250;
	g_kbd.pending = 1;
	return JS_UNDEFINED;
}

static void run_keyboard(void) {
	g_kbd.pending = 0;
	SwkbdState swkbd;
	char out[512];
	memset(out, 0, sizeof(out));
	swkbdInit(&swkbd, SWKBD_TYPE_NORMAL, 2, g_kbd.maxlen);
	swkbdSetHintText(&swkbd, g_kbd.hint);
	swkbdSetInitialText(&swkbd, g_kbd.initial);
	if (g_kbd.password) swkbdSetPasswordMode(&swkbd, SWKBD_PASSWORD_HIDE_DELAY);
	swkbdSetValidation(&swkbd, SWKBD_ANYTHING, 0, 0);
	SwkbdButton b = swkbdInputText(&swkbd, out, sizeof(out));
	JSValue global = JS_GetGlobalObject(g_ctx);
	JSValue fn = JS_GetPropertyStr(g_ctx, global, "__kbdResult");
	if (JS_IsFunction(g_ctx, fn)) {
		JSValue arg = (b == SWKBD_BUTTON_CONFIRM) ? JS_NewString(g_ctx, out) : JS_NULL;
		JSValue r = JS_Call(g_ctx, fn, global, 1, &arg);
		if (JS_IsException(r)) dump_exception(g_ctx);
		JS_FreeValue(g_ctx, r);
		JS_FreeValue(g_ctx, arg);
	}
	JS_FreeValue(g_ctx, fn);
	JS_FreeValue(g_ctx, global);
}

/* ------------------------------------------------------------------ */
/* networking: non-blocking TCP + TLS                                  */
/* ------------------------------------------------------------------ */

enum { NS_FREE = 0, NS_TCP_CONNECTING, NS_TLS_HANDSHAKE, NS_OPEN, NS_CLOSED, NS_ERROR };

#define MAX_CONNS 8

typedef struct {
	int state;
	int fd;
	int tls;
	mbedtls_ssl_context ssl;
	mbedtls_ssl_config conf;
	uint8_t *out; size_t out_len, out_cap;
	uint8_t *in; size_t in_len, in_cap;
	char err[160];
	char host[256];
	u64 started;
} Conn;

static Conn g_conns[MAX_CONNS];
static mbedtls_ctr_drbg_context g_drbg;
static mbedtls_x509_crt g_cacert;
static int g_tls_ready = 0;
static int g_tls_verify = 1;

static int entropy_cb(void *data, unsigned char *out, size_t len) {
	if (R_FAILED(PS_GenerateRandomBytes(out, len))) {
		for (size_t i = 0; i < len; i++) out[i] = rand() & 0xff;
	}
	return 0;
}

static void tls_global_init(void) {
	if (g_tls_ready) return;
	mbedtls_ctr_drbg_init(&g_drbg);
	mbedtls_ctr_drbg_seed(&g_drbg, entropy_cb, NULL, (const unsigned char *)"tetrio3ds", 9);
	mbedtls_x509_crt_init(&g_cacert);
	FILE *f = fopen("romfs:/cacert.pem", "rb");
	if (f) {
		fseek(f, 0, SEEK_END);
		long n = ftell(f);
		fseek(f, 0, SEEK_SET);
		unsigned char *buf = malloc(n + 1);
		fread(buf, 1, n, f);
		buf[n] = 0;
		fclose(f);
		int r = mbedtls_x509_crt_parse(&g_cacert, buf, n + 1);
		char msg[96];
		snprintf(msg, sizeof(msg), "cacert parse: %d", r);
		log_line(msg);
		free(buf);
	} else {
		log_line("cacert.pem missing from romfs");
	}
	g_tls_ready = 1;
}

static int bio_send(void *c, const unsigned char *buf, size_t len) {
	int fd = *(int *)c;
	int r = send(fd, buf, len, 0);
	if (r < 0) {
		if (errno == EAGAIN || errno == EWOULDBLOCK || errno == EINPROGRESS) return MBEDTLS_ERR_SSL_WANT_WRITE;
		return MBEDTLS_ERR_NET_SEND_FAILED;
	}
	return r;
}

static int bio_recv(void *c, unsigned char *buf, size_t len) {
	int fd = *(int *)c;
	int r = recv(fd, buf, len, 0);
	if (r < 0) {
		if (errno == EAGAIN || errno == EWOULDBLOCK) return MBEDTLS_ERR_SSL_WANT_READ;
		return MBEDTLS_ERR_NET_RECV_FAILED;
	}
	if (r == 0) return MBEDTLS_ERR_SSL_PEER_CLOSE_NOTIFY; /* EOF */
	return r;
}

static void conn_fail(Conn *c, const char *what, int code) {
	char e[100] = "";
	if (code < 0 && code > -0x8000) mbedtls_strerror(code, e, sizeof(e));
	snprintf(c->err, sizeof(c->err), "%s (%d) %s", what, code, e);
	c->state = NS_ERROR;
	char l[300];
	snprintf(l, sizeof(l), "net[%s]: %s", c->host, c->err);
	log_line(l);
}

static void buf_append(uint8_t **b, size_t *len, size_t *cap, const uint8_t *d, size_t n) {
	if (*len + n > *cap) {
		size_t nc = *cap ? *cap : 4096;
		while (nc < *len + n) nc *= 2;
		*b = realloc(*b, nc);
		*cap = nc;
	}
	memcpy(*b + *len, d, n);
	*len += n;
}

static void conn_release(Conn *c) {
	if (c->tls && c->state != NS_FREE) {
		mbedtls_ssl_free(&c->ssl);
		mbedtls_ssl_config_free(&c->conf);
	}
	if (c->fd >= 0) { closesocket(c->fd); c->fd = -1; }
	free(c->out); free(c->in);
	memset(c, 0, sizeof(*c));
	c->fd = -1;
	c->state = NS_FREE;
}

static void conn_start_tls(Conn *c) {
	tls_global_init();
	mbedtls_ssl_init(&c->ssl);
	mbedtls_ssl_config_init(&c->conf);
	int r = mbedtls_ssl_config_defaults(&c->conf, MBEDTLS_SSL_IS_CLIENT, MBEDTLS_SSL_TRANSPORT_STREAM, MBEDTLS_SSL_PRESET_DEFAULT);
	if (r) { conn_fail(c, "ssl_config_defaults", r); return; }
	mbedtls_ssl_conf_authmode(&c->conf, MBEDTLS_SSL_VERIFY_OPTIONAL);
	mbedtls_ssl_conf_ca_chain(&c->conf, &g_cacert, NULL);
	mbedtls_ssl_conf_rng(&c->conf, mbedtls_ctr_drbg_random, &g_drbg);
	static const char *alpn[] = { "http/1.1", NULL };
	mbedtls_ssl_conf_alpn_protocols(&c->conf, alpn);
	r = mbedtls_ssl_setup(&c->ssl, &c->conf);
	if (r) { conn_fail(c, "ssl_setup", r); return; }
	mbedtls_ssl_set_hostname(&c->ssl, c->host);
	mbedtls_ssl_set_bio(&c->ssl, &c->fd, bio_send, bio_recv, NULL);
	c->state = NS_TLS_HANDSHAKE;
}

/* Advance one connection: connect/handshake, flush output, read input. */
static void conn_step(Conn *c) {
	if (c->state == NS_TCP_CONNECTING) {
		struct pollfd p = { .fd = c->fd, .events = POLLOUT };
		int r = poll(&p, 1, 0);
		if (r > 0) {
			if (p.revents & (POLLERR | POLLHUP | POLLNVAL)) { conn_fail(c, "connect failed", -errno); return; }
			if (p.revents & POLLOUT) {
				if (c->tls) conn_start_tls(c);
				else c->state = NS_OPEN;
			}
		} else if (osGetTime() - c->started > 15000) {
			conn_fail(c, "connect timeout", 0);
			return;
		}
	}
	if (c->state == NS_TLS_HANDSHAKE) {
		int r = mbedtls_ssl_handshake(&c->ssl);
		if (r == 0) {
			uint32_t flags = mbedtls_ssl_get_verify_result(&c->ssl);
			/* tolerate a wrong console clock (expired/future), reject everything else */
			uint32_t bad = flags & ~(uint32_t)(MBEDTLS_X509_BADCERT_EXPIRED | MBEDTLS_X509_BADCERT_FUTURE);
			if (bad && g_tls_verify) {
				char vb[256];
				mbedtls_x509_crt_verify_info(vb, sizeof(vb), "", bad);
				conn_fail(c, vb, (int)bad);
				return;
			}
			c->state = NS_OPEN;
		} else if (r != MBEDTLS_ERR_SSL_WANT_READ && r != MBEDTLS_ERR_SSL_WANT_WRITE) {
			conn_fail(c, "tls handshake", r);
			return;
		} else if (osGetTime() - c->started > 30000) {
			conn_fail(c, "tls handshake timeout", 0);
			return;
		}
	}
	if (c->state != NS_OPEN) return;
	/* flush */
	while (c->out_len > 0) {
		int r = c->tls ? mbedtls_ssl_write(&c->ssl, c->out, c->out_len) : bio_send(&c->fd, c->out, c->out_len);
		if (r == MBEDTLS_ERR_SSL_WANT_READ || r == MBEDTLS_ERR_SSL_WANT_WRITE) break;
		if (r < 0) { conn_fail(c, "send", r); return; }
		memmove(c->out, c->out + r, c->out_len - r);
		c->out_len -= r;
	}
	/* read */
	uint8_t tmp[8192];
	for (int guard = 0; guard < 64; guard++) {
		int r = c->tls ? mbedtls_ssl_read(&c->ssl, tmp, sizeof(tmp)) : bio_recv(&c->fd, tmp, sizeof(tmp));
		if (r > 0) { buf_append(&c->in, &c->in_len, &c->in_cap, tmp, r); continue; }
		if (r == MBEDTLS_ERR_SSL_WANT_READ || r == MBEDTLS_ERR_SSL_WANT_WRITE) break;
		if (r == 0 || r == MBEDTLS_ERR_SSL_PEER_CLOSE_NOTIFY) { c->state = NS_CLOSED; break; }
		conn_fail(c, "recv", r);
		break;
	}
}

static Conn *conn_get(JSContext *ctx, JSValueConst v) {
	int32_t id = 0;
	JS_ToInt32(ctx, &id, v);
	if (id < 1 || id > MAX_CONNS) return NULL;
	Conn *c = &g_conns[id - 1];
	return c->state == NS_FREE ? NULL : c;
}

/* netOpen(host, port, tls) -> id. DNS is blocking; connect is not. */
static JSValue js_net_open(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	const char *host = JS_ToCString(ctx, argv[0]);
	int port = (int)arg_f(ctx, argc, argv, 1, 443);
	int tls = argc > 2 ? JS_ToBool(ctx, argv[2]) : 1;
	if (!host) return JS_EXCEPTION;
	int slot = -1;
	for (int i = 0; i < MAX_CONNS; i++) if (g_conns[i].state == NS_FREE) { slot = i; break; }
	if (slot < 0) { JS_FreeCString(ctx, host); return JS_ThrowInternalError(ctx, "too many connections"); }
	Conn *c = &g_conns[slot];
	memset(c, 0, sizeof(*c));
	c->fd = -1;
	c->tls = tls;
	c->started = osGetTime();
	snprintf(c->host, sizeof(c->host), "%s", host);
	JS_FreeCString(ctx, host);
	c->state = NS_TCP_CONNECTING;

	struct addrinfo hints, *res = NULL;
	memset(&hints, 0, sizeof(hints));
	hints.ai_family = AF_INET;
	hints.ai_socktype = SOCK_STREAM;
	char ps[8];
	snprintf(ps, sizeof(ps), "%d", port);
	int gr = getaddrinfo(c->host, ps, &hints, &res);
	if (gr != 0 || !res) { conn_fail(c, "dns lookup failed", gr); return JS_NewInt32(ctx, slot + 1); }
	c->fd = socket(AF_INET, SOCK_STREAM, IPPROTO_IP);
	if (c->fd < 0) { freeaddrinfo(res); conn_fail(c, "socket", -errno); return JS_NewInt32(ctx, slot + 1); }
	fcntl(c->fd, F_SETFL, fcntl(c->fd, F_GETFL, 0) | O_NONBLOCK);
	int r = connect(c->fd, res->ai_addr, res->ai_addrlen);
	freeaddrinfo(res);
	if (r == 0) {
		if (tls) conn_start_tls(c); else c->state = NS_OPEN;
	} else if (errno != EINPROGRESS && errno != EWOULDBLOCK && errno != EAGAIN && errno != EALREADY) {
		conn_fail(c, "connect", -errno);
	}
	return JS_NewInt32(ctx, slot + 1);
}

/* netPoll(id) -> 0 connecting | 1 open | 2 closed by peer | -1 error */
static JSValue js_net_poll(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	Conn *c = conn_get(ctx, argv[0]);
	if (!c) return JS_NewInt32(ctx, -1);
	conn_step(c);
	switch (c->state) {
	case NS_OPEN: return JS_NewInt32(ctx, 1);
	case NS_CLOSED: return JS_NewInt32(ctx, 2);
	case NS_ERROR: return JS_NewInt32(ctx, -1);
	default: return JS_NewInt32(ctx, 0);
	}
}

static JSValue js_net_error(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	Conn *c = conn_get(ctx, argv[0]);
	return JS_NewString(ctx, c ? c->err : "no such connection");
}

static JSValue js_net_send(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	Conn *c = conn_get(ctx, argv[0]);
	if (!c) return JS_FALSE;
	size_t len = 0;
	uint8_t *p = get_bytes(ctx, argv[1], &len);
	if (!p) return JS_ThrowTypeError(ctx, "netSend: expected bytes");
	buf_append(&c->out, &c->out_len, &c->out_cap, p, len);
	if (c->state == NS_OPEN) conn_step(c);
	return JS_TRUE;
}

static JSValue js_net_recv(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	Conn *c = conn_get(ctx, argv[0]);
	if (!c || c->in_len == 0) return JS_NULL;
	JSValue r = JS_NewArrayBufferCopy(ctx, c->in, c->in_len);
	c->in_len = 0;
	return r;
}

static JSValue js_net_close(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	Conn *c = conn_get(ctx, argv[0]);
	if (c) {
		if (c->tls && c->state == NS_OPEN) mbedtls_ssl_close_notify(&c->ssl);
		conn_release(c);
	}
	return JS_UNDEFINED;
}

static JSValue js_set_tls_verify(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
	g_tls_verify = JS_ToBool(ctx, argv[0]);
	return JS_UNDEFINED;
}

/* ------------------------------------------------------------------ */
/* setup                                                               */
/* ------------------------------------------------------------------ */

static const JSCFunctionListEntry n3ds_funcs[] = {
	JS_CFUNC_DEF("screen", 1, js_screen),
	JS_CFUNC_DEF("clear", 2, js_clear),
	JS_CFUNC_DEF("rect", 5, js_rect),
	JS_CFUNC_DEF("rects", 2, js_rects),
	JS_CFUNC_DEF("rectv", 6, js_rectv),
	JS_CFUNC_DEF("circle", 4, js_circle),
	JS_CFUNC_DEF("roundRect", 7, js_roundrect),
	JS_CFUNC_DEF("image", 6, js_image),
	JS_CFUNC_DEF("imageSize", 1, js_image_size),
	JS_CFUNC_DEF("text", 7, js_text),
	JS_CFUNC_DEF("textWidth", 2, js_text_width),
	JS_CFUNC_DEF("now", 0, js_now),
	JS_CFUNC_DEF("log", 1, js_log),
	JS_CFUNC_DEF("exit", 0, js_exit),
	JS_CFUNC_DEF("wifi", 0, js_wifi),
	JS_CFUNC_DEF("systemLanguage", 0, js_system_language),
	JS_CFUNC_DEF("random", 1, js_random),
	JS_CFUNC_DEF("aesCbcEncrypt", 3, js_aes_cbc),
	JS_CFUNC_DEF("readFile", 1, js_read_file),
	JS_CFUNC_DEF("writeFile", 2, js_write_file),
	JS_CFUNC_DEF("keyboard", 4, js_keyboard),
	JS_CFUNC_DEF("netOpen", 3, js_net_open),
	JS_CFUNC_DEF("netPoll", 1, js_net_poll),
	JS_CFUNC_DEF("netError", 1, js_net_error),
	JS_CFUNC_DEF("netSend", 2, js_net_send),
	JS_CFUNC_DEF("netRecv", 1, js_net_recv),
	JS_CFUNC_DEF("netClose", 1, js_net_close),
	JS_CFUNC_DEF("setTlsVerify", 1, js_set_tls_verify),
};

static char *read_romfs(const char *path, size_t *len) {
	FILE *f = fopen(path, "rb");
	if (!f) return NULL;
	fseek(f, 0, SEEK_END);
	long n = ftell(f);
	fseek(f, 0, SEEK_SET);
	char *buf = malloc(n + 1);
	*len = fread(buf, 1, n, f);
	buf[*len] = 0;
	fclose(f);
	return buf;
}

static void drain_jobs(void) {
	for (int i = 0; i < 10000; i++) {
		JSContext *c2;
		int r = JS_ExecutePendingJob(g_rt, &c2);
		if (r == 0) break;
		if (r < 0) dump_exception(c2);
	}
}

static void draw_crash(void) {
	text_cache_reset();
	C2D_TargetClear(g_targets[0], C2D_Color32(40, 0, 0, 255));
	C2D_TargetClear(g_targets[1], C2D_Color32(20, 0, 0, 255));
	C2D_SceneBegin(g_targets[0]);
	C2D_Text t;
	C2D_TextParse(&t, g_textbuf, "TETR.3DS crashed - press START to exit\n(details saved to sdmc:/3ds/tetrio3ds/log.txt)");
	C2D_DrawText(&t, C2D_WithColor, 8, 8, 0.5f, 0.5f, 0.5f, C2D_Color32(255, 200, 200, 255));
	C2D_SceneBegin(g_targets[1]);
	C2D_TextParse(&t, g_textbuf, g_crash);
	C2D_DrawText(&t, C2D_WithColor | C2D_WordWrap, 4, 4, 0.5f, 0.4f, 0.4f, C2D_Color32(255, 255, 255, 255), 312.0f);
}

int main(int argc, char **argv) {
	osSetSpeedupEnable(true);
	gfxInitDefault();
	C3D_Init(C3D_DEFAULT_CMDBUF_SIZE);
	C2D_Init(C2D_DEFAULT_MAX_OBJECTS * 4);
	C2D_Prepare();
	g_targets[0] = C2D_CreateScreenTarget(GFX_TOP, GFX_LEFT);
	g_targets[1] = C2D_CreateScreenTarget(GFX_BOTTOM, GFX_LEFT);
	g_textbuf = C2D_TextBufNew(TEXT_BUF_GLYPHS);
	romfsInit();
	g_sheet = C2D_SpriteSheetLoad("romfs:/gfx/sprites.t3x");
	psInit();
	cfguInit();
	acInit();
	mkdirs(APP_DIR);
	for (int i = 0; i < MAX_CONNS; i++) { g_conns[i].fd = -1; g_conns[i].state = NS_FREE; }

	static u32 *soc_buf;
	soc_buf = (u32 *)memalign(0x1000, 0x100000);
	if (soc_buf) socInit(soc_buf, 0x100000);

	g_rt = JS_NewRuntime();
	JS_SetMaxStackSize(g_rt, __stacksize__ - 96 * 1024);
	JS_SetMemoryLimit(g_rt, 0);
	g_ctx = JS_NewContext(g_rt);

	JSValue global = JS_GetGlobalObject(g_ctx);
	JSValue n3ds = JS_NewObject(g_ctx);
	JS_SetPropertyFunctionList(g_ctx, n3ds, n3ds_funcs, sizeof(n3ds_funcs) / sizeof(n3ds_funcs[0]));
	JS_SetPropertyStr(g_ctx, n3ds, "platform", JS_NewString(g_ctx, "3ds"));
	bool isNew = false;
	APT_CheckNew3DS(&isNew);
	JS_SetPropertyStr(g_ctx, n3ds, "isNew3DS", JS_NewBool(g_ctx, isNew));
	JS_SetPropertyStr(g_ctx, n3ds, "dataDir", JS_NewString(g_ctx, APP_DIR));
	JS_SetPropertyStr(g_ctx, global, "N3DS", n3ds);

	size_t src_len = 0;
	char *src = read_romfs("romfs:/app.js", &src_len);
	if (!src) {
		g_crashed = 1;
		snprintf(g_crash, sizeof(g_crash), "romfs:/app.js not found");
	} else {
		JSValue r = JS_Eval(g_ctx, src, src_len, "app.js", JS_EVAL_TYPE_GLOBAL);
		free(src);
		if (JS_IsException(r)) dump_exception(g_ctx);
		JS_FreeValue(g_ctx, r);
		drain_jobs();
	}

	JSValue frame_fn = JS_GetPropertyStr(g_ctx, global, "__frame");

	while (aptMainLoop() && !g_exit) {
		hidScanInput();
		u32 down = hidKeysDown(), held = hidKeysHeld(), up = hidKeysUp();
		touchPosition tp;
		hidTouchRead(&tp);
		circlePosition cp;
		hidCircleRead(&cp);

		C3D_FrameBegin(C3D_FRAME_SYNCDRAW);
		if (!g_crashed && JS_IsFunction(g_ctx, frame_fn)) {
			JSValue args[8] = {
				JS_NewInt64(g_ctx, down), JS_NewInt64(g_ctx, held), JS_NewInt64(g_ctx, up),
				JS_NewInt32(g_ctx, tp.px), JS_NewInt32(g_ctx, tp.py), JS_NewBool(g_ctx, (held & KEY_TOUCH) != 0),
				JS_NewInt32(g_ctx, cp.dx), JS_NewInt32(g_ctx, cp.dy),
			};
			JSValue r = JS_Call(g_ctx, frame_fn, global, 8, args);
			if (JS_IsException(r)) dump_exception(g_ctx);
			JS_FreeValue(g_ctx, r);
			drain_jobs();
		}
		if (g_crashed) {
			draw_crash();
			if (down & KEY_START) g_exit = 1;
		}
		C3D_FrameEnd(0);

		if (g_kbd.pending && !g_crashed) { run_keyboard(); drain_jobs(); }
	}

	for (int i = 0; i < MAX_CONNS; i++) if (g_conns[i].state != NS_FREE) conn_release(&g_conns[i]);
	JS_FreeValue(g_ctx, frame_fn);
	JS_FreeValue(g_ctx, global);
	JS_FreeContext(g_ctx);
	JS_FreeRuntime(g_rt);
	socExit();
	acExit();
	psExit();
	cfguExit();
	romfsExit();
	C2D_TextBufDelete(g_textbuf);
	C2D_Fini();
	C3D_Fini();
	gfxExit();
	if (g_log) fclose(g_log);
	return 0;
}
