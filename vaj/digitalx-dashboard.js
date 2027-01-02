import { MINUTE, HALF_HOUR, readMarket, readDirectSQL, SQL_FILE, readLimitFills, viewWindow, lineSegments, alignedTimeWindow, chartInsets, paintAlignedGuide, publishSharedChartView, priceOverlayFor, overlayPriceSeries } from './digitalx-market.js?v=20270102fillsv1';

const CLOUD = 'https://d251mfkhswowwo.cloudfront.net/';
const $ = id => document.getElementById(id);
const sideLabel = side => side === 'BUY' ? '매수' : '매도';
const sideColor = side => side === 'BUY' ? '#ff827e' : '#83b8ff';
const formatter = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const detailFormatter = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const timeLabel = time => formatter.format(time);
const fmtPrice = value => value.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
const fmtIndex = value => value.toFixed(6);
const indicatorTitles = { v: 'V30 · 30분 가격 변화', a: 'A30 · V30의 1분 변화', j: 'J30 · A30의 1분 변화' };
const panelColor = { price: '#72d5c2', v: '#7adcc5', a: '#ffd18b', j: '#ec9ac3' };
let coin = 'BTC', interval = HALF_HOUR, hours = 3, key = 'v', sourceMode = 'sql';
let data = null, fills = [], fillSource = null, plotFocus = null, view = null, axis = null;
let generation = 0, marketSource = null, marketRefreshing = false, request = null;

async function get(url, parse, parent) {
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.any([parent, AbortSignal.timeout(5500)]) });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return parse(await response.text());
}
async function getFile(name, parse, signal, needsCopy = () => false) {
  let primary = null;
  const stamp = '?t=' + Date.now();
  try { primary = await get(CLOUD + name + stamp, parse, signal); }
  catch (error) { if (signal.aborted) throw error; }
  if (primary !== null && !needsCopy(primary)) return { data: primary, source: 'feed' };
  try {
    const backup = await get('./data/' + name + stamp, parse, signal);
    if (primary !== null && (backup.at(-1)?.time ?? 0) <= (primary.at(-1)?.time ?? 0)) {
      return { data: primary, source: 'feed' };
    }
    return { data: backup, source: 'backup' };
  } catch (error) {
    if (primary !== null) return { data: primary, source: 'feed' };
    throw error;
  }
}

async function getSQL(signal) {
  const stamp = '?t=' + Date.now();
  let primary = null;
  try { primary = await get(CLOUD+SQL_FILE+stamp, readDirectSQL, signal); }
  catch (error) { if(signal.aborted) throw error; }
  if(primary && Date.now()-primary.generated<=3*MINUTE)
    return {data:primary,source:'sql-feed'};
  try {
    const backup = await get('./data/'+SQL_FILE+stamp, readDirectSQL, signal);
    if (!primary || backup.generated > primary.generated)
      return {data:backup,source:'sql-backup'};
  } catch(error) { if(signal.aborted) throw error; }
  if(primary) return {data:primary,source:'sql-feed'};
  throw new Error('SQL 공개 스냅샷 미게시 또는 조회 실패');
}

function status(message, warning = false) {
  $('status').classList.toggle('warn', warning);
  $('status').lastElementChild.textContent = message;
}
function fillStatus(message, warning = false) {
  $('fills-status').classList.toggle('warn', warning);
  $('fills-status').textContent = message;
}
function lastValid(rows) {
  return rows?.findLast(row => row.price !== null);
}

async function load(reset = false) {
  if (marketRefreshing && !reset) return;
  request?.abort();
  request = new AbortController();
  const revision = ++generation, selected = coin, mode=sourceMode, signal = request.signal;
  marketRefreshing = true;
  if (reset || !data) {
    data = null; fills = []; fillSource = null; marketSource = null; plotFocus = null; view = null;
    status(selected + (mode==='sql'?' · SQL 공개 자료 연결 중':' · 이전 자료 확인 중'));
    fillStatus(mode==='archive'?'이전 지정가 확인 자료 확인 중':'실제 체결 시각 확인 중');
    render();
  }
  const archivedMarket=()=>getFile(selected + '_VAJ_1m.csv', readMarket, signal,
    rows => Date.now() - lastValid(rows)?.time > 5 * MINUTE);
  let marketResult, fillResult=null;
  if(mode==='sql'){
    try{
      const result=await getSQL(signal);
      marketResult=result.data.market[selected]
        ? {status:'fulfilled',value:{data:result.data.market[selected],source:result.source}}
        : {status:'missing-eth'};
      if(result.data.fills!==null && marketResult.status==='fulfilled')fillResult={status:'fulfilled',value:{data:result.data.fills[selected],source:result.source}};
    }catch(error){
      if(signal.aborted || revision!==generation)return;
      if(data && marketSource?.startsWith('sql-')) marketResult={status:'rejected'};
      else if(selected==='ETH') marketResult={status:'missing-eth'};
      else{
        try{
          const archive=await archivedMarket();
          marketResult={status:'fulfilled',value:{data:archive.data,source:'archive-fallback'}};
        }catch{marketResult={status:'rejected'};}
      }
    }
  }else{
    [marketResult,fillResult]=await Promise.allSettled([
      archivedMarket(),getFile(selected+'_fills.csv',readLimitFills,signal)
    ]);
  }
  if (revision !== generation) return;
  marketRefreshing = false;
  if (marketResult.status === 'fulfilled') {
    data = marketResult.value.data;
    marketSource = marketResult.value.source;
    const row = lastValid(data);
    const lag = Math.max(0, Math.floor((Date.now() - row.time) / MINUTE));
    const freshness = lag > 3 ? ' · 가격 게시 지연 ' + (lag >= 60
      ? Math.floor(lag / 60).toLocaleString('ko-KR') + '시간 ' + (lag % 60) + '분' : lag + '분') : '';
    const label=marketSource==='archive-fallback'?'SQL 공개 자료 미게시/조회 실패 · 이전 CSV 보관본 (새 자료 아님)':
      marketSource==='sql-feed'?(selected==='ETH'?'ETH 독립 SQL 공개 자료':'직접 SQL 공개 자료'):marketSource==='sql-backup'?'직접 SQL 공개 보관본':'이전 CSV 자료 (새 SQL 자료 아님)';
    status(selected + '/KRW · '+label+' · 최근 확정 가격 ' + timeLabel(row.time) + ' KST' + freshness,
      lag > 3 || !marketSource.startsWith('sql-') || marketSource==='sql-backup');
  } else if (marketResult.status==='missing-eth') {
    data=null;marketSource=null;view=null;
    status('ETH/KRW · SQL 공개 시세 미게시 또는 조회 실패 · 임의 가격/이전 CSV 대체 없음',true);
  } else if (data) status(selected + ' · 새 자료 조회 실패 · 직전 '+(marketSource?.startsWith('sql-')?'SQL':'이전')+' 자료 표시', true);
  else status(selected + (mode==='sql'?' · SQL 공개 자료 미게시 또는 조회 실패 · 표시할 자료 없음':' · 이전 자료 조회 실패'), true);
  if(mode==='sql'){
    if(fillResult?.status==='fulfilled') {
      fills=fillResult.value.data;fillSource=fillResult.value.source;
      const latest=fills.at(-1);
      fillStatus((latest?'실제 지정가 체결 최근 '+detailFormatter.format(latest.time)+' KST':'현재 게시 구간에 확인된 실제 체결 없음')+' · 시각·방향만 표시'+(fillSource==='sql-backup'?' · 보관본':''),fillSource==='sql-backup');
    }else{fills=[];fillSource=null;fillStatus('실제 체결 시각 자료 미게시 또는 조회 실패 · 임의 체결 표시 없음',true);}
  }else if (fillResult?.status === 'fulfilled') {
    fills = fillResult.value.data;
    fillSource = fillResult.value.source;
    const latest = fills.at(-1);
    const notice = latest ? '이전 자료의 마지막 확인 지정가 체결 ' + detailFormatter.format(latest.time) + ' KST'
      : '이전 공개 자료에 확인된 지정가 체결이 없습니다.';
    fillStatus(notice + (fillSource === 'backup' ? ' · 게시 보관본' : '') +
      (fills.length && fills.every(row => row.price === null) ? ' · 시각만 제공' : ''), true);
  }else{
    fillStatus(fills.length ? '새 조회 실패 · 이전 확인 자료 표시' : '이전 지정가 확인 자료 미게시 또는 조회 실패 · 미확인 거래는 표시하지 않습니다.', true);
  }
  render();
}

function renderMetrics() {
  const priceRow = lastValid(data);
  const row = data?.at(-1);
  const price = priceRow ? fmtPrice(priceRow.price) + ' 원' : '—';
  const values = [['최근 확정가', price], ...['v', 'a', 'j'].map(id => [
    id.toUpperCase() + '30', row?.[id] == null ? '—' : fmtIndex(row[id]),
  ])];
  $('metrics').replaceChildren(...values.map(([name, value]) => {
    const box = document.createElement('div'); box.className = 'metric';
    const label = document.createElement('small'); label.textContent = name;
    const figure = document.createElement('strong'); figure.textContent = value;
    box.append(label, figure); return box;
  }));
}

function markedEvents() {
  return (view?.events ?? []).filter(event => event.kind==='fill' ?
    fillSource!==null && $(event.side.toLowerCase()).checked : $('signals').checked);
}

function context(id) {
  const canvas = $(id);
  const { width: w, height: h } = canvas.getBoundingClientRect();
  if (!w || !h) return null;
  const density = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(w * density); canvas.height = Math.round(h * density);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(density, density);
  return { ctx, w, h };
}

function chart(id, points, field, step, events, provisional = null) {
  const surface = context(id);
  if (!surface) return;
  const { ctx, w, h } = surface;
  let lines = lineSegments(points, field, step);
  const indicatePrice = field === 'price';
  if (!view) { $(id + '-empty').hidden = false; return; }
  const overlayEnabled=indicatePrice && $('price-overlay').checked;
  const snapshot=overlayEnabled ? priceOverlayFor(coin,axis) : null;
  const overlay=overlayPriceSeries(snapshot,axis);
  // 30m remains the selected chart. A thin observed 1m line gives a fair
  // same-minute comparison with 1m forecasts, without changing the data.
  const comparison=overlayEnabled && step===HALF_HOUR ?
    lineSegments(view.visible,'price',MINUTE) : [];
  const candidates = [...lines,...comparison].flat().map(point => point.value);
  candidates.push(...overlay.flatMap(s=>s.points.map(p=>p.value)));
  if (provisional) candidates.push(provisional.price);
  if (indicatePrice) for (const event of events) if (event.kind === 'fill' && event.price !== null) candidates.push(event.price);
  if (!indicatePrice && candidates.length) candidates.push(0);
  $(id + '-empty').hidden = candidates.length > 0;
  const assets = candidates.length ? candidates : [0, 1];
  let lo = Math.min(...assets), hi = Math.max(...assets);
  const pad = Math.max((hi - lo) * .12, Math.max(Math.abs(lo), Math.abs(hi), .000001) * .00012);
  lo -= pad; hi += pad;
  const label = indicatePrice ? fmtPrice : fmtIndex;
  ctx.font = '11px system-ui,sans-serif';
  const labels = Array.from({ length: 5 }, (_, i) => label(hi - (hi - lo) * i / 4));
  const {left,right} = chartInsets(w);
  const top = 16, bottom = h - 28;
  const { start, end } = view;
  const x = t => left + (t - start) / (end - start) * (right - left);
  const y = value => bottom - (bottom - top) * (value - lo) / (hi - lo);

  ctx.font = '11px system-ui,sans-serif';
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#a9bed1';
  labels.forEach((text, i) => {
    const yy = top + (bottom - top) * i / 4;
    ctx.fillText(text, left - 5, yy);
    ctx.strokeStyle = '#293a4c'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(left, yy); ctx.lineTo(right, yy); ctx.stroke();
  });
  paintAlignedGuide(ctx,axis,x,left,right,top,bottom,w);
  if (!indicatePrice && candidates.length) {
    ctx.strokeStyle = '#a6b6ca'; ctx.lineWidth = 1;
    ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.moveTo(left, y(0)); ctx.lineTo(right, y(0)); ctx.stroke(); ctx.setLineDash([]);
  }

  ctx.save(); ctx.beginPath(); ctx.rect(left - 1, top - 8, right - left + 2, bottom - top + 9); ctx.clip();
  const ordered = [...events].sort((a, b) => Number(a.kind === 'fill') - Number(b.kind === 'fill'));
  for (const event of ordered) {
    const px = x(event.time);
    ctx.strokeStyle = sideColor(event.side);
    ctx.globalAlpha = event.kind === 'fill' ? .82 : .64;
    ctx.lineWidth = event.kind === 'fill' ? 1.65 : 1.05;
    ctx.setLineDash(event.kind === 'signal' ? [4, 4] : []);
    ctx.beginPath(); ctx.moveTo(px, top); ctx.lineTo(px, bottom); ctx.stroke();
  }
  ctx.setLineDash([]); ctx.globalAlpha = 1;

  function drawOverlayLine(points,color,dash,width,alpha=1) {
    if(!points.length)return;
    ctx.save();ctx.strokeStyle=color;ctx.fillStyle=color;ctx.lineWidth=width;
    ctx.globalAlpha=alpha;ctx.setLineDash(dash);ctx.beginPath();
    if(points.length===1){
      ctx.arc(x(points[0].time),y(points[0].value),2.5,0,2*Math.PI);ctx.fill();
    }else{
      ctx.moveTo(x(points[0].time),y(points[0].value));
      for(const p of points.slice(1))ctx.lineTo(x(p.time),y(p.value));
      ctx.stroke();
    }
    ctx.restore();
  }
  for(const line of comparison)drawOverlayLine(line,'#60a5fa',[],1.1,.75);
  ctx.strokeStyle = panelColor[field]; ctx.fillStyle = panelColor[field]; ctx.lineWidth = 2;
  for (const line of lines) {
    if (line.length === 1) {
      ctx.beginPath(); ctx.arc(x(line[0].time), y(line[0].value), 2.9, 0, 2 * Math.PI); ctx.fill();
    } else {
      ctx.beginPath(); ctx.moveTo(x(line[0].time), y(line[0].value));
      line.slice(1).forEach(point => ctx.lineTo(x(point.time), y(point.value)));
      ctx.stroke();
    }
  }
  if (provisional) {
    const previous = lines.at(-1)?.at(-1);
    if (previous && provisional.time - previous.time < HALF_HOUR) {
      ctx.setLineDash([2, 5]); ctx.beginPath();
      ctx.moveTo(x(previous.time), y(previous.value)); ctx.lineTo(x(provisional.time), y(provisional.price));
      ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.beginPath(); ctx.arc(x(provisional.time), y(provisional.price), 3.4, 0, 2 * Math.PI); ctx.fill();
  }

  for(const s of overlay)drawOverlayLine(s.points,
    s.kind==='reference'?'#fb923c':s.side==='SELL'?'#ef4444':'#22c55e',
    s.kind==='reference'?[6,4]:[4,3],s.kind==='reference'?2.3:1.8);
  if(snapshot && overlayEnabled){
    ctx.save();ctx.strokeStyle='#f8fafc';ctx.lineWidth=1.2;
    for(const p of snapshot.crossings ?? []){
      if(p.t<axis.start||p.t>axis.end||!Number.isFinite(p.price))continue;
      ctx.fillStyle=p.side==='UP'?'#22c55e':'#ef4444';
      ctx.beginPath();ctx.arc(x(p.t),y(p.price),3.5,0,2*Math.PI);ctx.fill();ctx.stroke();
    }
    ctx.restore();
  }

  let lastLabel = -100;
  for (const event of events) {
    const px = x(event.time), ink = sideColor(event.side);
    const at = indicatePrice && event.kind === 'fill' ? event.price : field === 'v' && event.kind === 'signal' ? 0 : null;
    if (at !== null && candidates.length) {
      ctx.beginPath(); ctx.arc(px, y(at), 3.5, 0, 2 * Math.PI);
      ctx.fillStyle = ink; ctx.fill();
    }
    if (indicatePrice && event.kind === 'fill') {
      ctx.beginPath(); ctx.moveTo(px - 3, top - 2); ctx.lineTo(px + 3, top - 2); ctx.lineTo(px, top + 3);
      ctx.closePath(); ctx.fillStyle = ink; ctx.fill();
      if (Math.abs(px - lastLabel) > 28) {
        ctx.font = 'bold 10px system-ui,sans-serif'; ctx.textBaseline = 'top'; ctx.textAlign = 'center';
        ctx.fillText(sideLabel(event.side), Math.min(right - 11, Math.max(left + 11, px)), top + 5);
        lastLabel = px;
      }
    }
  }
  if (plotFocus && events.includes(plotFocus)) {
    const px = x(plotFocus.time);
    ctx.strokeStyle = '#f1f8ff'; ctx.lineWidth = 1;
    ctx.setLineDash([2, 2]); ctx.beginPath(); ctx.moveTo(px, top - 2); ctx.lineTo(px, bottom); ctx.stroke(); ctx.setLineDash([]);
  }
  ctx.restore();
}

function draw() {
  const snapshot=priceOverlayFor(coin,axis);
  const enabled=$('price-overlay').checked;
  $('overlay-key').hidden=!enabled;
  $('overlay-minute-key').hidden=!enabled||interval!==HALF_HOUR;
  $('overlay-status').hidden=!enabled;
  if(enabled){
    const paths=overlayPriceSeries(snapshot,axis);
    const n=paths.filter(p=>p.kind==='forecast').length;
    $('overlay-status').textContent=!axis?'가격 자료 확인 중':
      !snapshot?'예측·기준선 자료 연결 중':
      (n?'표시 가능한 예측 경로 '+n+'개':'선택 범위에 표시 가능한 예측 없음')+
      (snapshot.feedNote?' · '+snapshot.feedNote:'')+
      ' · 주황 기준선은 예측 가격이 아닙니다.';
  }
  const events = markedEvents();
  chart('price', view?.prices ?? [], 'price', interval, events, view?.pending);
  chart('indicator', view?.visible ?? [], key, MINUTE, events);
}

function renderEvents() {
  const list = $('event-list');
  const events = markedEvents().filter(event => event.kind === 'fill').sort((a, b) => b.time - a.time);
  $('event-count').textContent = events.length + '건';
  list.replaceChildren();
  if (!events.length) {
    const label = document.createElement('p'); label.className = 'event-empty'; label.textContent = fillSource === null ? '지정가 확인 자료를 불러오지 못했습니다.' : '선택 범위에 확인된 지정가 체결이 없습니다.';
    list.append(label); return;
  }
  for (const event of events.slice(0, 24)) {
    const button = document.createElement('button'); button.type = 'button';
    button.className = 'event ' + event.side.toLowerCase() + ' ' + event.kind;
    button.setAttribute('aria-pressed', String(plotFocus === event));
    const used = '지정가 체결';
    const eventTime = event.kind === 'fill' ? detailFormatter.format(event.time) : timeLabel(event.time);
    button.textContent = eventTime + ' ' + sideLabel(event.side) + ' ' + used;
    button.title = event.kind === 'fill' && event.price !== null ? '체결가 ' + fmtPrice(event.price) + '원' : button.textContent;
    button.onclick = () => { plotFocus = plotFocus === event ? null : event; renderEvents(); draw(); };
    list.append(button);
  }
  if (events.length > 24) {
    const label = document.createElement('span'); label.className = 'event-empty';
    label.textContent = '최근 24건 표시'; list.append(label);
  }
}

function render() {
  renderMetrics();
  axis = alignedTimeWindow(data,hours);
  view = axis ? viewWindow(data, fills, hours, interval, Date.now(), axis) : null;
  plotFocus = null;
  $('price-title').textContent = '디지털엑스 ' + (interval / MINUTE) + '분 종가';
  $('price-note').textContent = view ? timeLabel(view.start) + ' – ' + timeLabel(view.end) + ' KST · KRW · 기준 '+timeLabel(axis.origin)+' 이후 30분' : '원화(KRW) · 한국시간';
  $('indicator-note').textContent = axis ? timeLabel(axis.start)+' – '+timeLabel(axis.end)+' KST · 확정 1분봉' : '확정 1분봉마다 계산';
  $('indicator-title').textContent = indicatorTitles[key];
  $('live-key').hidden = !view?.pending;
  $('coins').querySelector('[data-coin="ETH"]').disabled=sourceMode==='archive';
  $('historical-events').hidden = false;
  $('historical-events').querySelector('h2').textContent=sourceMode==='archive'?'이전 자료의 지정가 매수·매도':'실제 지정가 매수·매도';
  $('historical-events').querySelector('p').textContent=sourceMode==='archive'?'보관 자료 중 지정가로 확인된 체결만 표시합니다. 새 전략의 거래는 아닙니다.':'거래소에서 확인된 실제 체결 시각과 방향만 표시합니다. 수량·금액·체결가는 비공개입니다.';
  $('fill-legend').hidden = fillSource===null;
  $('fill-legend').lastChild.textContent=sourceMode==='archive'?'이전 자료의 지정가 체결':'실제 지정가 체결: 실선';
  for (const id of ['buy','sell']) { $(id).disabled=fillSource===null; $(id).closest('label').hidden=false; }
  if(view && data){
    const covered=Math.max(0,Math.floor((axis.origin-data[0].time)/MINUTE)+1);
    if(covered<hours*60) $('price-note').textContent+=' · 현재 보유 범위 '+covered+'분 (누락 구간 연결 안 함)';
  }
  renderEvents(); draw();
  publishSharedChartView({coin,hours,interval,axis,market:data ?? [],sourceMode,marketSource});
}

for (const [id, attribute, update] of [
  ['coins', 'coin', value => { if (coin !== value) { coin = value; load(true); } }],
  ['intervals', 'interval', value => { interval = Number(value) * MINUTE; render(); }],
  ['ranges', 'hours', value => { hours = Number(value); render(); }],
  ['indicators', 'key', value => { key = value; render(); }],
]) $(id).onclick = event => {
  const button = event.target.closest('button[data-' + attribute + ']');
  if (!button) return;
  $(id).querySelectorAll('button').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
  update(button.dataset[attribute]);
};
for (const id of ['buy', 'sell', 'signals']) $(id).onchange = () => { plotFocus = null; renderEvents(); draw(); };
$('data-source').onchange=()=>{
  sourceMode=$('data-source').value;
  if(sourceMode==='archive' && coin==='ETH'){
    coin='BTC'; $('coins').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.coin==='BTC')));
  }
  load(true);
};
$('price-overlay').onchange=draw;
window.addEventListener('vaj-price-overlay',draw);
$('refresh').onclick = () => load();
new ResizeObserver(draw).observe($('price'));
setInterval(() => { if (!document.hidden) load(); }, MINUTE);
load(true);
