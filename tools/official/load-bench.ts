import { warmupOfficialCore } from '../../js/tetrio/official/host';
declare const print: any;
const t0 = Date.now();
warmupOfficialCore();
(typeof print === 'function' ? print : console.log)(`warmup total ${Date.now() - t0} ms`);
