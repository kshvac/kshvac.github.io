export const MINUTE = 60_000;
export const HALF_HOUR = 30 * MINUTE;
export const trusted = new Set(['ACTUAL', 'VERIFIED_NO_TRADE']);

function csv(text) {
  const records = [];
  let row = [], field = '', quoted = false;
  const body = text.replace(/^\uFEFF/, '');
  for (let i = 0; i <= body.length; i++) {
    const char = i === body.length ? '\n' : body[i];
    if (quoted) {
      if (i === body.length) throw new Error('CSV 따옴표 형식 오류');
      if (char === '"' && body[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === ',' || char === '\n' || char === '\r') {
      row.push(field); field = '';
      if (char !== ',') {
        if (row.some(v => v.trim())) records.push(row);
        row = [];
        if (char === '\r' && body[i + 1] === '\n') i++;
      }
    } else if (char === '"' && !field) quoted = true;
    else field += char;
  }
  const headers = (records.shift() ?? []).map(s => s.trim());
  return { headers, rows: records.filter(row => row.length === headers.length)
    .map(row => Object.fromEntries(headers.map((header, i) => [header, row[i]]))) };
}

const num = input => typeof input === 'string' && input.trim() ? Number(input.trim()) : NaN;

function timestamp(row) {
  const raw = num(row.timestamp);
  if (Number.isFinite(raw)) return raw < 1e11 ? raw * 1000 : raw;
  const value = row.time_utc || row.filled_at;
  return value && /(?:Z|[+-][0-9:]{4,5})$/i.test(value) ? Date.parse(value) : NaN;
}

export function readMarket(text, now = Date.now()) {
  const { headers, rows } = csv(text);
  if (!headers.includes('source') || !headers.includes('close') ||
      !headers.some(h => h === 'quality' || h === 'actual')) throw new Error('디지털엑스 분봉 열이 없습니다.');
  const input = new Map();
  for (const row of rows) {
    const time = timestamp(row), price = num(row.close);
    if (row.source?.trim().toUpperCase() !== 'DIGITALX' || !Number.isFinite(time) ||
        time % MINUTE || time + MINUTE > now || !(price > 0)) continue;
    const checkedStamp = row.time_utc ? timestamp({ time_utc: row.time_utc.trim() }) : time;
    if (checkedStamp !== time) continue;
    const prev = input.get(time);
    const valid = row.quality ? trusted.has(row.quality.trim().toUpperCase()) : row.actual === '1';
    if (prev?.conflict) continue;
    if (!prev || (!prev.valid && valid)) input.set(time, { time, price, valid });
    else if (valid && prev.valid && price !== prev.price) input.set(time, { time, price, valid: false, conflict: true });
  }
  const keys = [...input.keys()].sort((a, b) => a - b);
  if (!keys.length) throw new Error('확정 디지털엑스 분봉이 없습니다.');
  if (!keys.some(time => input.get(time).valid)) throw new Error('검증된 디지털엑스 가격이 없습니다.');
  return deriveMarket(input, keys, false);
}

function deriveMarket(input, keys, exactCross) {
  const derived = new Map();
  const output = keys.map(open => {
    const current = input.get(open);
    const back = input.get(open - HALF_HOUR);
    const previous = derived.get(open - MINUTE);
    const v = current.valid && back?.valid
      ? (current.price === back.price ? 0 : Math.log(current.price) - Math.log(back.price)) : null;
    const a = v !== null && previous?.v != null ? v - previous.v : null;
    const j = a !== null && previous?.a != null ? a - previous.a : null;
    const side = a === null ? null
      : (exactCross ? previous.v < 0 && v >= 0 : previous.v <= 0 && v >= 0 && v > previous.v) ? 'BUY'
      : previous.v > 0 && v <= 0 ? 'SELL' : null;
    const value = { time: open + MINUTE, price: current.valid ? current.price : null, v, a, j, side };
    derived.set(open, value);
    return value;
  });
  return output;
}

// Public market series and optional verified fill time/direction only; never account, quantity or execution price.
export const SQL_SCHEMA = 'DIGITALX_DIRECT_SQL_PUBLIC_V1';
export const SQL_FILE = 'direct-sql-market.json';
export const SQL_MAX_MINUTES = 1500;
function hasKeys(value, expected) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key));
}
export function readDirectSQL(text, now = Date.now()) {
  const doc = JSON.parse(text);
  if (!(hasKeys(doc, ['schema','source','cutoff','generated_at','coins']) || hasKeys(doc, ['schema','source','cutoff','generated_at','coins','fills'])) ||
      doc.schema !== SQL_SCHEMA || doc.source !== 'DIRECT_RAW_SQL' ||
      !(hasKeys(doc.coins, ['BTC','WLD']) || hasKeys(doc.coins, ['BTC','WLD','ETH'])) ||
      !Number.isSafeInteger(doc.cutoff) || doc.cutoff <= 0 || doc.cutoff % MINUTE ||
      doc.cutoff + MINUTE > now ||
      typeof doc.generated_at !== 'string' || !/Z$/.test(doc.generated_at))
    throw new Error('SQL 공개 자료 계약 불일치');
  const generated = Date.parse(doc.generated_at);
  if (!Number.isFinite(generated) || generated < doc.cutoff + MINUTE ||
      generated >= doc.cutoff + 2*MINUTE || generated > now)
    throw new Error('SQL 공개 자료 시간 오류');
  const market = {};
  const keys = {};
  for (const coin of ['BTC','WLD','ETH'].filter(c=>Object.hasOwn(doc.coins,c))) {
    const rows = doc.coins[coin];
    if (!Array.isArray(rows) || !rows.length || rows.length > SQL_MAX_MINUTES)
      throw new Error('SQL 공개 자료 범위 오류');
    const input = new Map();
    let previous = 0;
    for (const row of rows) {
      if (!hasKeys(row, ['timestamp','close','quality']) ||
          !Number.isSafeInteger(row.timestamp) || row.timestamp % MINUTE ||
          row.timestamp <= doc.cutoff - SQL_MAX_MINUTES*MINUTE ||
          row.timestamp > doc.cutoff ||
          row.timestamp <= previous ||
          !['ACTUAL','VERIFIED_NO_TRADE','UNKNOWN_GAP'].includes(row.quality) ||
          (trusted.has(row.quality) ? !Number.isFinite(row.close) || row.close <= 0 : row.close !== null))
        throw new Error('SQL 공개 분봉 오류');
      input.set(row.timestamp,{time:row.timestamp,price:row.close,valid:trusted.has(row.quality)});
      previous=row.timestamp;
    }
    keys[coin]=Array.from(input.keys());
    if ((coin !== 'ETH' && keys[coin].at(-1)!== doc.cutoff) || !Array.from(input.values()).some(row=>row.valid))
      throw new Error('SQL 공개 분봉 종료 또는 유효성 오류');
    market[coin]=deriveMarket(input,keys[coin],true);
  }
  if (keys.BTC.length!==keys.WLD.length || keys.BTC.some((t,i)=>t!==keys.WLD[i]))
    throw new Error('SQL 공개 BTC/WLD 기준 분봉 불일치');
  let fills=null;
  if (Object.hasOwn(doc,'fills')) {
    if(!hasKeys(doc.fills,['BTC','WLD','ETH'])) throw new Error('체결 시각 자료 계약 오류');
    fills={};let count=0;
    for(const coin of ['BTC','WLD','ETH']) {
      const rows=doc.fills[coin];if(!Array.isArray(rows))throw new Error('체결 자료 범위 오류');
      let previous=null;
      fills[coin]=rows.map(r=>{
        if(!hasKeys(r,['timestamp','side'])||!Number.isSafeInteger(r.timestamp)||r.timestamp<=doc.cutoff-SQL_MAX_MINUTES*MINUTE||r.timestamp>generated||!['BUY','SELL'].includes(r.side)||previous&&(r.timestamp<previous.timestamp||r.timestamp===previous.timestamp&&r.side<=previous.side))throw new Error('체결 시각 또는 방향 오류');
        previous=r;count++;return {time:r.timestamp,side:r.side,price:null,kind:'fill'};
      });
    }
    if(count>3000)throw new Error('체결 시각 자료 범위 초과');
  }
  return {cutoff:doc.cutoff,generated,market,fills};
}

export function readFills(text) {
  const { headers, rows } = csv(text);
  if (!headers.includes('side') || !headers.some(h => ['timestamp', 'time_utc', 'filled_at'].includes(h)))
    throw new Error('체결 CSV에 시각 또는 매매 구분이 없습니다.');
  return rows.map(row => {
    const time = timestamp(row), side = row.side.trim().toUpperCase();
    const price = num(row.price ?? row.filled_price);
    return { time, side, price: price > 0 ? price : null, kind: 'fill' };
  }).filter(row => Number.isFinite(row.time) && ['BUY', 'SELL'].includes(row.side))
    .sort((a, b) => a.time - b.time);
}

// Public fill feed only: reject old untyped CSV, never guess from dates or signals.
export function readLimitFills(text) {
  const { headers, rows } = csv(text);
  if (!headers.includes('order_type')) throw new Error('지정가 확인 자료 미게시');
  if (rows.some(row => !['limit', 'market', 'unknown'].includes(row.order_type)))
    throw new Error('주문 유형 열 형식 오류');
  return rows.filter(row => row.order_type === 'limit').map(row => {
    const time = timestamp(row), side = row.side?.trim().toUpperCase();
    if (!Number.isFinite(time) || !['BUY', 'SELL'].includes(side))
      throw new Error('지정가 체결 시각 또는 방향 오류');
    const price = num(row.price ?? row.filled_price);
    return { time, side, price: price > 0 ? price : null, kind: 'fill' };
  }).sort((a, b) => a.time - b.time);
}

// Shared chart contract: all four time-series charts use candle CLOSE times.
// Only the last verified market price anchors the selected history + 30 min.
export function alignedTimeWindow(market, hours) {
  const row = market?.findLast(p => Number.isFinite(p.price) && p.price > 0);
  if (!row || !Number.isFinite(hours) || hours <= 0) return null;
  return { start: row.time - hours*60*MINUTE, origin: row.time, end: row.time+HALF_HOUR };
}
export function alignedForecasts(forecasts) {
  // Existing JSON exporter uses the candle OPEN timestamp; readMarket uses CLOSE.
  return (forecasts ?? []).filter(f => Number.isSafeInteger(f.origin) &&
    f.origin % MINUTE === 0 && Array.isArray(f.points)).map(f => ({
    ...f, origin: f.origin+MINUTE,
    points: f.points.filter(p => Number.isSafeInteger(p.t) && p.t % MINUTE === 0)
      .map(p => ({...p,t:p.t+MINUTE}))
  }));
}
export function chartInsets(w) { return {left:Math.min(84,Math.max(66,w*.23)),right:w-10}; }
export function alignedTicks(axis,w) {
  const count=w>=650?6:3;
  return Array.from({length:count},(_,i) => i===0?axis.start:i===count-1?axis.end:
    Math.round((axis.start+(axis.end-axis.start)*i/(count-1))/MINUTE)*MINUTE);
}
const chartFormatter = new Intl.DateTimeFormat('ko-KR',{
  timeZone:'Asia/Seoul',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
});
export function alignedTimeLabel(t) { return chartFormatter.format(t); }
export function paintAlignedGuide(ctx,axis,x,left,right,top,bottom,w) {
  ctx.save();
  const at=x(axis.origin);
  ctx.fillStyle='rgba(251,146,60,.065)';
  ctx.fillRect(at,top,right-at,bottom-top);
  ctx.strokeStyle='#cbd5e1';ctx.lineWidth=1;ctx.setLineDash([3,4]);
  ctx.beginPath();ctx.moveTo(at,top);ctx.lineTo(at,bottom);ctx.stroke();
  ctx.setLineDash([]);
  ctx.font='11px system-ui,sans-serif';ctx.textBaseline='top';ctx.fillStyle='#a9bed1';
  const ticks=alignedTicks(axis,w);
  ticks.forEach((t,i)=>{
    const px=x(t);
    ctx.strokeStyle='rgba(169,190,209,.12)';
    ctx.beginPath();ctx.moveTo(px,top);ctx.lineTo(px,bottom);ctx.stroke();
    ctx.textAlign=i===0?'left':i===ticks.length-1?'right':'center';
    ctx.fillText(alignedTimeLabel(t),px,bottom+8);
  });
  ctx.restore();
}
// Overlay snapshots use the same normalized candle-close time as the main view.
let sharedPriceOverlay = null;
export function publishPriceOverlay(value) {
  sharedPriceOverlay=value;
  window.dispatchEvent(new CustomEvent('vaj-price-overlay'));
}
export function priceOverlayFor(coin,axis) {
  if(!axis || sharedPriceOverlay?.coin!==coin ||
     sharedPriceOverlay.origin!==axis.origin) return null;
  return sharedPriceOverlay;
}
export function overlayPriceSeries(overlay,axis) {
  if(!overlay || !axis)return [];
  const positive=p=>Number.isFinite(p.price)&&p.price>0;
  const inside=p=>p.time>=axis.start&&p.time<=axis.end;
  const result=[];
  for(const f of overlay.forecasts ?? []) {
    if(!Number.isSafeInteger(f.origin)||f.origin>axis.origin)continue;
    const pts=[{t:f.origin,price:f.price},...f.points.filter(p=>p.t>f.origin)]
      .map(p=>({time:p.t,price:positive(p)?p.price:null}));
    // Separate paths by reservation and minute gaps. Never interpolate missing data.
    const lines=lineSegments(pts,'price',MINUTE);
    for(const line of lines){
      const visible=line.filter(inside);
      if(visible.length)result.push({kind:'forecast',side:f.side,points:visible});
    }
  }
  if(overlay.zero?.origin===axis.origin){
    for(const line of lineSegments(overlay.zero.reference.map(p=>({time:p.t,price:positive(p)?p.price:null})),'price',MINUTE)){
      const visible=line.filter(inside);
      if(visible.length)result.push({kind:'reference',points:visible});
    }
  }
  return result;
}
let sharedChartView = null;
export function getSharedChartView() { return sharedChartView; }
export function publishSharedChartView(value) {
  sharedChartView=value;
  window.dispatchEvent(new CustomEvent('vaj-aligned-view'));
}

export function viewWindow(market, fills, hours, interval, now = Date.now(), axis = null) {
  const last = axis?.origin ?? market.at(-1)?.time ?? 0;
  const lastFill = fills.at(-1)?.time ?? 0;
  const end = axis?.end ?? Math.max(last, Math.min(lastFill, now));
  const start = axis?.start ?? end - hours * 60 * MINUTE;
  const visible = market.filter(row => row.time >= start && row.time <= (axis?.origin ?? end));
  const prices = interval === MINUTE ? visible : visible.filter(row => row.time % HALF_HOUR === 0);
  const live = interval === HALF_HOUR ? visible.findLast(row => row.price !== null) : null;
  const pending = live && live.time > Math.floor(last / HALF_HOUR) * HALF_HOUR ? live : null;
  const signals = visible.filter(row => row.side !== null).map(row => ({
    time: row.time, side: row.side, price: row.price, kind: 'signal',
  }));
  const events = [...fills.filter(row => row.time >= start && row.time <= Math.min(end,now)), ...signals];
  return { start, end, prices, visible, pending, events };
}

export function lineSegments(rows, key, interval) {
  const lines = [];
  let line = [], previous = null;
  for (const row of rows) {
    const value = row[key];
    if (value === null || value === undefined || !Number.isFinite(value) ||
        (previous !== null && row.time - previous !== interval)) {
      if (line.length) lines.push(line);
      line = [];
    }
    if (value !== null && value !== undefined && Number.isFinite(value)) {
      line.push({ time: row.time, value });
      previous = row.time;
    } else previous = null;
  }
  if (line.length) lines.push(line);
  return lines;
}
