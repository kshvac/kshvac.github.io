const URL =
  'https://d251mfkhswowwo.cloudfront.net/prediction_public.json';

let data = null;
const el = id => document.getElementById(id);

function draw(id, actual, forecasts, key) {
  const canvas = el(id);
  const w = Math.max(280, canvas.clientWidth);
  const h = canvas.clientHeight || 240;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = w*dpr;
  canvas.height = h*dpr;

  const ctx = canvas.getContext('2d');
  ctx.scale(dpr,dpr);

  const start = actual[0]?.t;
  const end = Math.max(
    actual.at(-1)?.t || 0,
    ...forecasts.flatMap(f=>f.points.map(p=>p.t))
  );

  const points = [
    ...actual,
    ...forecasts.flatMap(f=>f.points)
  ].filter(p=>p.t>=start && Number.isFinite(p[key]));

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

  const left=78, right=w-12;
  const top=15, bottom=h-28;
  const x=t=>left+(t-start)/(end-start)*(right-left);
  const y=v=>bottom-(v-lo)/(hi-lo)*(bottom-top);

  ctx.font='11px sans-serif';

  for(let i=0;i<=4;i++){
    const v=lo+(hi-lo)*i/4;
    ctx.strokeStyle='#34465a';
    ctx.beginPath();
    ctx.moveTo(left,y(v));
    ctx.lineTo(right,y(v));
    ctx.stroke();
    ctx.fillStyle='#a0aec0';
    ctx.fillText(key==='price'
      ? Math.round(v).toLocaleString('ko-KR')
      : v.toFixed(5),3,y(v)+4);
  }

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
      if(p.t<start || !Number.isFinite(p[key])){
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
  ctx.restore();

  ctx.fillStyle='#a0aec0';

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

function render(){
  if(!data)return;

  const coin=el('prediction-coin').value;
  const d=data.coins[coin];
  renderResearch(coin);
  renderAccuracy(coin);

  draw('prediction-price',d.actual,d.forecasts,'price');
  draw('prediction-v30',d.actual,d.forecasts,'v30');

  const buy=d.forecasts.filter(
    f=>f.side!=='SELL').length;
  const sell=d.forecasts.filter(
    f=>f.side==='SELL').length;

  el('prediction-summary').textContent =
    '상승 예측 '+buy+'건 · 하락 예측 '+sell+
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
  try{
    const response=await fetch(URL,{cache:'no-store'});
    if(!response.ok)throw Error('HTTP '+response.status);

    data=await response.json();
    const age=Date.now()-Date.parse(data.updated_at);

    el('prediction-status').textContent =
      (age>180000?'갱신 지연 · ':'')+
      '갱신: '+new Date(data.updated_at)
        .toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});

    render();
  }catch(e){
    el('prediction-status').textContent =
      '예측 데이터 연결 실패 · '+e.message;
  }
}

el('prediction-coin').addEventListener('change',render);
window.addEventListener('resize',render);
setInterval(load,60000);
load();
