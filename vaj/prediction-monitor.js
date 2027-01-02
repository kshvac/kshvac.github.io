import { getSharedChartView, alignedForecasts, chartInsets, paintAlignedGuide, publishPriceOverlay } from './digitalx-market.js?v=20270102fillsv1';
const URL =
  'https://d251mfkhswowwo.cloudfront.net/prediction_public.json';

let data = null, predictionLoadFailed = false, legacyRequest = 0, legacyActive = false;
const el = id => document.getElementById(id);

// Shared market data is already normalized to verified candle CLOSE times.
// Only observed positive prices enter the exact V30=0 reference.
const MINUTE_MS = 60000;
function zeroReference(actual, now = Date.now()) {
  const prices = new Map(), conflicts = new Set();
  for (const p of actual) {
    if (!Number.isSafeInteger(p.t) || p.t % MINUTE_MS !== 0 ||
        p.t > now || !Number.isFinite(p.price) || p.price <= 0) continue;
    if (prices.has(p.t) && prices.get(p.t) !== p.price) conflicts.add(p.t);
    prices.set(p.t, p.price);
  }
  for (const t of conflicts) prices.delete(t);
  const origin = Math.max(...prices.keys());
  if (!Number.isFinite(origin)) return null;
  const reference = Array.from({length: 31}, (_, i) => ({
    t: origin + i * MINUTE_MS,
    price: prices.get(origin + (i - 30) * MINUTE_MS) ?? null
  }));
  return { origin, reference, prices };
}

function referenceCrossings(forecasts, zero) {
  const refs = new Map(zero.reference.map(p => [p.t, p.price]));
  const crosses = new Map();
  // Latest reservation wins for each target minute. Never join separate paths.
  for (const f of [...forecasts].sort((a,b) => a.origin-b.origin)) {
    if (!Number.isSafeInteger(f.origin) || f.origin > zero.origin) continue;
    const pts = [{t:f.origin,price:zero.prices.get(f.origin)}, ...f.points];
    for (let i=1; i<pts.length; i++) {
      const a=pts[i-1], b=pts[i], ra=refs.get(a.t), rb=refs.get(b.t);
      if (b.t <= zero.origin || b.t-a.t !== MINUTE_MS ||
          ![a.price,b.price,ra,rb].every(v => Number.isFinite(v) && v>0)) continue;
      const da=a.price-ra, db=b.price-rb;
      const side=da<0 && db>=0 ? 'UP' : da>0 && db<=0 ? 'DOWN' : null;
      // A newer comparable forecast can invalidate an older crossing.
      crosses.set(b.t, side ? {t:b.t,price:b.price,side} : null);
    }
  }
  return [...crosses.values()].filter(Boolean);
}

let referenceView = null;
const kstMinute = t => new Date(t).toLocaleString('ko-KR',{
  timeZone:'Asia/Seoul', month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
});
const krw = v => v.toLocaleString('ko-KR',{maximumFractionDigits:8})+'원';
function showReferenceDetail() {
  const output=el('zero-reference-detail');
  if (!referenceView) {
    output.textContent='검증된 기준 가격 자료 부족';
    return;
  }
  const {zero,forecasts}=referenceView;
  const h=Number(el('zero-reference-minute').value);
  const p=zero.reference[h];
  const forecast=[...forecasts].filter(f=>f.origin<=zero.origin)
    .sort((a,b)=>b.origin-a.origin)
    .flatMap(f=>f.points.filter(q=>q.t===p.t && Number.isFinite(q.price) && q.price>0))[0];
  const base=Number.isFinite(p.price) ? krw(p.price) : '확정 자료 없음';
  const compare=forecast && Number.isFinite(p.price)
    ? ' · 예측 '+krw(forecast.price)+' · 차이 '+krw(forecast.price-p.price)
    : ' · 비교할 예측 없음 또는 기준 자료 부족';
  output.textContent='+'+h+'분 ('+kstMinute(p.t)+' KST 분봉) · 기준 '+base+compare;
}

function draw(id, actual, forecasts, key, zero = null, axis = null) {
  const canvas = el(id);
  const w = canvas.clientWidth;
  if (!w) return;
  const h = canvas.clientHeight || 240;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = w*dpr;
  canvas.height = h*dpr;

  const ctx = canvas.getContext('2d');
  ctx.scale(dpr,dpr);

  const overlay = key==='price' && zero && el('zero-reference-toggle').checked;
  const start = axis?.start ?? actual[0]?.t;
  const end = axis?.end ?? Math.max(
    actual.at(-1)?.t || 0,
    ...forecasts.flatMap(f=>f.points.map(p=>p.t))
  );

  const points = [
    ...actual,
    ...forecasts.flatMap(f=>f.points),
    ...(overlay ? zero.reference : [])
  ].filter(p=>p.t>=start && p.t<=end && Number.isFinite(p[key]));

  if (!points.length || end<=start) {
    ctx.fillStyle='#a0aec0';
    ctx.fillText('검증 데이터 부족',20,30);
    return;
  }

  const values=points.map(p=>p[key]);
  if(key==='v30') values.push(0);

  let lo=Math.min(...values);
  let hi=Math.max(...values);
  const pad=(hi-lo || Math.abs(hi)*0.01 || 0.001)*0.08;
  lo-=pad;
  hi+=pad;

  const {left,right}=chartInsets(w);
  if(right<=left || h<=45)return;
  const top=15, bottom=h-28;
  const x=t=>left+(t-start)/(end-start)*(right-left);
  const y=v=>bottom-(v-lo)/(hi-lo)*(bottom-top);

  ctx.font='11px system-ui,sans-serif';

  for(let i=0;i<=4;i++){
    const v=lo+(hi-lo)*i/4;
    ctx.strokeStyle='#34465a';
    ctx.beginPath();
    ctx.moveTo(left,y(v));
    ctx.lineTo(right,y(v));
    ctx.stroke();
    ctx.fillStyle='#a0aec0';ctx.textAlign='right';ctx.textBaseline='middle';
    ctx.fillText(key==='price'
      ? v.toLocaleString('ko-KR',{maximumFractionDigits:2})
      : v.toFixed(6),left-5,y(v));
  }

  if(axis)paintAlignedGuide(ctx,axis,x,left,right,top,bottom,w);
  ctx.save();
  ctx.beginPath();
  ctx.rect(left,top,right-left,bottom-top);
  ctx.clip();

  function line(rows,color,dash,width){
    ctx.beginPath();
    ctx.strokeStyle=color;
    ctx.lineWidth=width;
    ctx.setLineDash(dash);
    let prev=null;

    for(const p of rows){
      if(p.t<start || p.t>end || !Number.isFinite(p[key])){
        prev=null;
        continue;
      }

      if(prev===null || (key!=='error_pct' && p.t-prev>60000))
        ctx.moveTo(x(p.t),y(p[key]));
      else
        ctx.lineTo(x(p.t),y(p[key]));

      prev=p.t;
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if(key==='v30'){
    ctx.strokeStyle='#94a3b8';
    ctx.beginPath();
    ctx.moveTo(left,y(0));
    ctx.lineTo(right,y(0));
    ctx.stroke();
  }

  for(const f of forecasts)
    line(f.points,
      f.side==='SELL'?'#ef4444':'#22c55e',
      [4,4],1.4);


  // RESERVATION_MARKERS
  if(key==='price' || key==='v30'){
    ctx.strokeStyle='#eab308';
    ctx.lineWidth=1;
    ctx.setLineDash([3,4]);

    for(const f of forecasts){
      if(f.origin<start || f.origin>end)continue;
      ctx.beginPath();
      ctx.moveTo(x(f.origin),top);
      ctx.lineTo(x(f.origin),bottom);
      ctx.stroke();
    }

    ctx.setLineDash([]);
  }

  line(actual,'#60a5fa',[],2);
  if (overlay) {
    line(zero.reference,'#fb923c',[6,4],2.4);
    // Show isolated known reference points as dots; missing minutes stay gaps.
    ctx.fillStyle='#fb923c';
    for (const p of zero.reference) if (Number.isFinite(p.price)) {
      ctx.beginPath();ctx.arc(x(p.t),y(p.price),2,0,Math.PI*2);ctx.fill();
    }
     for (const p of referenceCrossings(forecasts,zero)) {
      ctx.beginPath();ctx.arc(x(p.t),y(p.price),4,0,Math.PI*2);
      ctx.fillStyle=p.side==='UP'?'#22c55e':'#ef4444';ctx.fill();
      ctx.strokeStyle='#f8fafc';ctx.stroke();
    }
    const selected=zero.reference[Number(el('zero-reference-minute').value)];
    if(selected && Number.isFinite(selected.price)){
      ctx.beginPath();ctx.arc(x(selected.t),y(selected.price),5,0,Math.PI*2);
      ctx.strokeStyle='#fff';ctx.lineWidth=1.5;ctx.stroke();
    }
  }
  ctx.restore();
  if (key==='price') {
    canvas.onclick=overlay ? event=>{
      const px=event.clientX-canvas.getBoundingClientRect().left;
      const t=start+(px-left)/(right-left)*(end-start);
      const h=Math.round((t-zero.origin)/MINUTE_MS);
      if(h>=1 && h<=30){el('zero-reference-minute').value=String(h);showReferenceDetail();renderPrice();}
    } : null;
  }

  if(axis)return;
  ctx.fillStyle='#a0aec0';ctx.textAlign='left';ctx.textBaseline='alphabetic';

  for(let i=0;i<=3;i++){
    const t=start+(end-start)*i/3;
    const label=new Date(t).toLocaleTimeString('ko-KR',{
      timeZone:'Asia/Seoul',
      hour:'2-digit',minute:'2-digit',hour12:false
    });
    ctx.fillText(label,Math.min(x(t),w-40),h-8);
  }
}


function renderResearch(coin){
  let panel = el('prediction-research-summary');

  if(!panel){
    panel = document.createElement('div');
    panel.id = 'prediction-research-summary';
    panel.style.lineHeight = '1.9';
    el('prediction-panel').appendChild(panel);
  }

  const e = data.evaluation?.[coin] || {};
  const m = data.models?.models?.[coin] || {};
  const f = data.failures?.coins?.[coin]
         || data.failures?.[coin] || {};

  const pct = n => Number.isFinite(n)
    ? (n*100).toFixed(1)+'%' : '집계 중';

  const lines = [
    '예측 연구 및 자동 학습',
    '검증 표본: '+(e.samples ?? '집계 중'),
    'V30 예약 후보: '+(e.reservation_candidates ?? '집계 중'),
    'V30 돌파 적중: '+(e.confirmed_cross ?? '집계 중'),
    'V30 적중률: '+pct(e.precision),
    'V30 재현율: '+pct(e.recall),
    '예측 확인: '+(f.confirmed ?? '집계 중'),
    '가격 불일치 취소: '+(f.price_mismatch ?? '집계 중'),
    '데이터 오류: '+(f.data_error ?? '집계 중'),
    '모델 상태: '+(m.status ?? '집계 중'),
    '개선 모델 전환: '+
      (m.live_switch_allowed === true ? '허용' : '미허용'),
    '연구 결과이며 실제 거래 수익률이 아닙니다.'
  ];

  panel.replaceChildren();

  for(const line of lines){
    const row=document.createElement('div');
    row.textContent=line;
    panel.appendChild(row);
  }
}


function renderAccuracy(coin){
  let panel = el('prediction-accuracy');

  if(!panel){
    panel=document.createElement('div');
    panel.id='prediction-accuracy';
    panel.innerHTML=`
      <h3>5분 예측 오차 및 적중률</h3>
      <canvas id="prediction-error-chart"
        style="width:100%;height:220px"></canvas>
      <p id="prediction-accuracy-summary"></p>
    `;
    el('prediction-panel').appendChild(panel);
  }

  const rows=(data.accuracy?.[coin] || [])
    .filter(r=>r.horizon===5)
    .sort((a,b)=>a.t-b.t);

  const recent=rows.slice(-100);

  draw(
    'prediction-error-chart',
    recent.map(r=>({t:r.t,error_pct:r.error_pct})),
    [],
    'error_pct'
  );


  // ROLLING_ACCURACY
  if(!el('prediction-rolling-chart')){
    const heading=document.createElement('h3');
    heading.textContent='최근 20건 이동평균 예측 오차';

    const canvas=document.createElement('canvas');
    canvas.id='prediction-rolling-chart';
    canvas.style.width='100%';
    canvas.style.height='220px';

    panel.appendChild(heading);
    panel.appendChild(canvas);
  }

  const rolling=rows.map((r,i)=>{
    const window=rows.slice(Math.max(0,i-19),i+1);
    return {
      t:r.t,
      error_pct:window.reduce(
        (a,b)=>a+b.error_pct,0
      )/window.length
    };
  }).slice(-100);

  draw('prediction-rolling-chart',rolling,[],'error_pct');

  const n=recent.length;

  if(!n){
    el('prediction-accuracy-summary').textContent=
      '5분 예측 검증 자료 수집 중';
    return;
  }

  const mean=recent.reduce(
    (a,r)=>a+r.error_pct,0
  )/n;

  const match=recent.filter(r=>r.matched).length;

  el('prediction-accuracy-summary').textContent=
    '최근 검증 '+n+'건 · 평균 로그가격 오차 '+
    mean.toFixed(3)+'% · 허용오차 내 적중률 '+
    (match/n*100).toFixed(1)+'%';
}

function alignedInputs(){
  const shared=getSharedChartView();
  const coin=shared?.coin ?? 'BTC';
  const axis=shared?.axis ?? null;
  const actual=(shared?.market ?? []).map(p=>({t:p.time,price:p.price,v30:p.v}));
  const forecasts=shared?.sourceMode==='archive' ? alignedForecasts(data?.coins?.[coin]?.forecasts).filter(f=>axis && f.origin<=axis.origin) : [];
  return {coin,axis,actual,forecasts};
}

function renderPrice(){
  const d=alignedInputs();
  const zero=zeroReference(d.actual);
  referenceView=zero ? {zero,forecasts:d.forecasts} : null;
  const age=Date.now()-Date.parse(data?.updated_at);
  const feedNote=!legacyActive ? '현재 공개 시세에서 계산한 기준선 (이전 예측 미사용)' : predictionLoadFailed ? '예측 조회 실패'+(data?'(직전 자료)':'') :
    !data ? '예측 자료 연결 중' : !Number.isFinite(age) ? '예측 갱신 시각 미확인' :
    age>180000 ? '예측 게시 지연' : '예측 자료 수신';
  publishPriceOverlay(d.axis ? {
    coin:d.coin,origin:d.axis.origin,forecasts:d.forecasts,zero,
    crossings:zero?referenceCrossings(d.forecasts,zero):[],feedNote
  } : null);
  const status=el('zero-reference-status');
  if(zero){
    const known=zero.reference.slice(1).filter(p=>Number.isFinite(p.price)).length;
    const lag=Math.max(0,Math.floor((Date.now()-zero.origin)/MINUTE_MS));
    status.textContent='공통 기준 분봉 종료 '+kstMinute(zero.origin)+' KST · '+known+'/30분 확정'
      +(lag>3?' · 데이터 '+lag+'분 지연 (기준 분봉 이후 구간)':'')
      +' · 예측 교차 '+referenceCrossings(d.forecasts,zero).length+'건 (체결 아님)';
  }else status.textContent='확정 가격 자료 부족';
  el('zero-reference-detail').hidden=!el('zero-reference-toggle').checked;
  el('zero-reference-minute').disabled=!zero || !el('zero-reference-toggle').checked;
  showReferenceDetail();
  draw('prediction-price',d.actual,d.forecasts,'price',zero,d.axis);
}
function renderAligned(){
  const d=alignedInputs();
  el('prediction-coin').value=d.coin;
  el('prediction-range').textContent=d.axis ?
    kstMinute(d.axis.start)+' – '+kstMinute(d.axis.end)+' KST · 위 그래프와 동일 · 기준 '+kstMinute(d.axis.origin) :
    '공통 가격 자료 확인 중';
  renderPrice();
  draw('prediction-v30',d.actual,d.forecasts,'v30',null,d.axis);
}

function render(){
  renderAligned();
  if(!legacyActive || !data)return;

  const coin=alignedInputs().coin;
  const d=data.coins[coin];
  if(!d)return;
  renderResearch(coin);
  renderAccuracy(coin);

  const buy=d.forecasts.filter(
    f=>f.side!=='SELL').length;
  const sell=d.forecasts.filter(
    f=>f.side==='SELL').length;

  el('prediction-summary').textContent =
    '이전 자료 · 상승 예측 '+buy+'건 · 하락 예측 '+sell+
    '건 · 실제 체결과는 구분됩니다.';

  let panel=el('prediction-direction-summary');
  if(!panel){
    panel=document.createElement('div');
    panel.id='prediction-direction-summary';
    panel.style.cssText=
      'padding:12px;line-height:1.8;white-space:pre-line';
    el('prediction-summary').after(panel);
  }

  const stats=data.direction_compare?.coins?.[coin]||{};
  const lines=[
    '청색: 실제 가격 / 녹색: 상승 예측 / 적색: 하락 예측',
    '방향별 예측 정확도'
  ];

  for(const side of ['BUY','SELL']){
    lines.push(side==='BUY'?'상승 예측':'하락 예측');

    for(let h=1;h<=5;h++){
      const r=stats[side]?.[String(h)];
      lines.push(r
        ? `${h}분: 오차 ${r.mae_pct.toFixed(3)}% · 일치율 ${r.match_pct.toFixed(1)}% · 표본 ${r.samples}건`
        : `${h}분: 학습 자료 수집 중`);
    }
  }

  panel.textContent=lines.join('\n');
}

async function load(){
  if(!legacyActive)return;
  const revision=++legacyRequest;
  try{
    const response=await fetch(URL,{cache:'no-store'});
    if(!response.ok)throw Error('HTTP '+response.status);

    const received=await response.json();
    if(!legacyActive || revision!==legacyRequest)return;
    data=received;
    predictionLoadFailed=false;
    const age=Date.now()-Date.parse(data.updated_at);

    el('prediction-status').textContent =
      '이전 자료 · '+(age>180000?'갱신 지연 · ':'')+
      '기록 시각: '+new Date(data.updated_at)
        .toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});

    render();
  }catch(e){
    if(!legacyActive || revision!==legacyRequest)return;
    predictionLoadFailed=true;
    el('prediction-status').textContent =
      '이전 예측 자료 조회 실패';
    renderPrice();
  }
}

function syncView(){
  const active=getSharedChartView()?.sourceMode==='archive';
  if(active!==legacyActive){
    legacyActive=active;
    ++legacyRequest;
    data=null;predictionLoadFailed=false;
    for(const id of ['prediction-research-summary','prediction-accuracy','prediction-direction-summary']){
      if(el(id))el(id).hidden=!active;
    }
    el('prediction-summary').textContent='';
    if(active) {
      el('prediction-status').textContent='이전 예측 자료 확인 중 (새 전략과 별도)';
      load();
    }
  }
  if(!legacyActive){
    el('prediction-status').textContent='새 SQL 보기 · 예측 예약/거래와 연결하지 않음. 아래는 표시 중인 확정 시세로 계산한 V30=0 기준선입니다.';
  }
  render();
}
window.addEventListener('vaj-aligned-view',syncView);
el('zero-reference-toggle').addEventListener('change',renderPrice);
el('zero-reference-minute').addEventListener('input',renderPrice);
window.addEventListener('resize',render);
setInterval(load,60000);
syncView();
