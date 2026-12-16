# VAJ 모바일 화면 개선 기록

## 2026-12-16 KST
- 공통 [개발원칙](https://github.com/kshvac/BTC-WLD-Trading/blob/main/DEVELOPMENT_PRINCIPLES.md) 예습 및 복습.
- 목적: 기존 PC 화면과 실제 데이터·매매 표시 기능을 유지하면서 작은 휴대폰 화면의 가독성과 터치 조작을 개선한다.
- 변경 커밋: [619caae](https://github.com/kshvac/kshvac.github.io/commit/619caae331511f5b44db4d072c51b679d28a18fb). 기존 vaj/digitalx-dashboard.css에 650px 이하 반응형 스타일과 350px 이하 좁은 화면 스타일만 추가. 최근 확정가 전폭, V/A/J 지표 3열, 코인/가격 간격 및 조회 범위 재배치, 최소 44px 터치 버튼, 차트 크기 조정, 이벤트 줄바꿈, 예측 패널 간격 및 글자 개선.
- 기존 index.html, digitalx-dashboard.js, prediction-monitor.js 및 데이터 처리 기능 재사용. AWS/실거래/장부/데이터 수집 변경 없음. AWS 사용자 작업 0회.
- 검증 PASS(정적 범위): CSS 중괄호 균형, HTML 및 동적 ID 일치, 기존 CSS 보존, 모바일 미디어쿼리 범위, GitHub 저장 후 blob SHA 일치, 기존 HTML/주요 JS SHA 유지.
- PENDING: GitHub Pages 실제 배포 및 320/375/390/430px 브라우저 렌더링, 휴대폰 세로·가로 화면, 터치 조작. 공개 URL은 현재 웹 조회 도구에서 열리지 않았고 해당 커밋의 push workflow 조회 결과는 비어 있음. 배포 및 시각 검증 성공으로 표현하지 않는다.
- 자체평가 MIXED: 기존 CSS만 수정하여 개발 범위를 최소화하고 정적 확인을 완료했으나 실제 브라우저 검증과 게시 반영 확인이 남아 있다.
- 다음: 사용자가 기존 URL을 휴대폰에서 새로고침하여 확인. 문제가 있으면 해당 화면만 수정. 기존 거래 프로그램 검증을 반복하지 않는다.

## 2026-12-16 KST — 실제 지정가 체결 표시
- 개발원칙 예습 및 복습. 기존 공개 CSV는 timestamp,time_utc,side만 포함하여 주문 유형을 구분하지 못함. V30 신호와 체결이 함께 나열되어 혼동 발생.
- 기존 readMarket/viewWindow/chart/event list 재사용. order_type=limit인 확인 자료만 실제 체결 목록과 기본 그래프에 표시. V30 신호는 그래프에서 선택적으로 켤 수 있고 목록에는 표시하지 않음. 미체결·시장가·unknown 제외. 기존 미분류 CSV는 오류/미게시로 표시하고 시각만으로 지정가를 추정하지 않음. 캐시 갱신을 위해 모듈 URL 버전 변경.
- 데이터 공급 측 주문 유형 추가 필요. 기존 자동매매 코드 및 장부 미변경. 브라우저와 공개 배포 검증 PENDING.

### 지정가 표시 연결 및 검증
- 웹 커밋 [5c20146b](https://github.com/kshvac/kshvac.github.io/commit/5c20146b9431a343620bd1dfcf8fcac0e4a5d570).
- 데이터 공급 개발 커밋 [f405aa14](https://github.com/kshvac/BTC-WLD-Trading/commit/f405aa14b7c6bbf59805cd89a9a53ddd0fd8eab5), [df908b7c](https://github.com/kshvac/BTC-WLD-Trading/commit/df908b7c23f13926c6dded983249ff96492a8ffe). 기존 export_digitalx_fills.py에서 거래소 체결 archive와 확인된 정산 장부를 주문 ID/코인/방향으로 내부 연결하고, 기존 공개 3개 열에 order_type만 추가. 확인된 양의 체결과 exchangeOrderType 근거 필요, 예상 주문 유형만으로 분류 금지. 과거 근거 없는 주문 unknown, 동일 시각/방향에 혼합 유형이면 unknown. 주문 ID·잔고·수량·개인정보 추가 게시 없음. 기존 CSV 이력 유지 및 fills-only publisher 구/신 스키마 호환. S3 게시 키·권한·거래 실행 모듈 변경 없음.
- PASS: 실제 커밋의 JS readLimitFills 함수에 합성 데이터로 지정가 매수/매도, 시장가 및 unknown 제외, 구형 미분류 CSV 거부, 빈 신규 CSV 확인; 목록의 신호 제외 및 체크박스 기본 OFF 정적 확인.
- PENDING: AWS 기존 게시 소스 일치 여부, 신규 exporter 자체 테스트, 게시 및 공개 데이터 반영, 실제 RC3 체결 데이터와 웹 표시 대조. 웹 반영 전/구형 feed는 미게시 또는 조회 실패로 표시하며 실제 체결 0건으로 단정하지 않음. AWS 운영 거래 프로그램은 수정하지 않는다.
- 자체평가 GOOD(기존 데이터/표시 모듈 재사용 및 근거 없는 지정가 분류 방지), PENDING(게시/실제 브라우저와 거래 검증). 다음: AWS에서 기존 두 게시 파일만 고정 커밋으로 안전하게 교체하고 기존 게시 작업으로 확인.

## 2026-12-16 KST — 미래 V30=0 기준 가격 시각화
- 공통 개발원칙 예습·복습. 기존 prediction-monitor.js 및 공개 prediction_public.json의 검증 가격 재사용. 거래 프로그램, 데이터 수집, AWS 변경 없음.
- V30(t+h)=0 iff P(t+h)=P(t+h−30분). 최근 검증 분봉을 기준으로 1~30분 기준 가격을 계산, 주황 점선으로 기존 가격 예측 차트에 추가. 가격은 예측하지 않고 알려진 과거 가격만 사용. 누락·충돌·미확정 자료 제외. 자료 지연 시 기준 분봉 및 지연 표시. 기존 예측과 비교한 예상 교차만 별도 원으로 표시(체결 아님). 최근 60분 및 이후 30분 뷰, 토글 OFF 시 기존 조회 범위 복원. 모바일 1~30분 슬라이더와 그래프 탭으로 기준가/예측가/차이 조회.
- PASS: 후보 JS 파싱, 합성 데이터 30분 이동/경계/누락/충돌/미확정 제외/상하향 교차/비연속 교차 제외/빈 자료, HTML 제어 ID 연결. 기존 지정가 표시와 주문 모듈 변경 없음. PENDING: 실제 공개 feed와 브라우저 및 GitHub Pages 게시 검증. 자체평가 GOOD(최소 변경 및 기존 모듈 활용), PENDING(실제 시각 확인). 다음: 기존 페이지 새로고침 후 확인. 이전 지정가 공급 모듈의 AWS 적용 여부와 별개.

## 2026-12-16 KST — 상하 그래프 공통 시간축
- 원인: 위는 선택 1~24시간 CSV 분봉 종료 시각, 아래는 독립 JSON 최근 60분+30분 및 분봉 시작 시각; 코인과 축 여백도 독립. 사용자 화면에서 불일치 확인.
- 기존 market/viewWindow/차트 및 zeroReference 재사용. 동일 코인·조회시간·최신 검증 분봉 종료 시각 기준으로 가격/V30(A/J 선택 포함)/예측 가격/예측 V30 네 그래프의 시작·끝·눈금·좌우 여백 동기화. 선택 과거 범위에 기준 이후 30분을 추가, 흰 세로선과 음영으로 구분. 하단 관측 가격/V30은 상단과 동일한 검증 CSV, 기존 예측 JSON은 예측·정확도 자료로만 사용. export_prediction_web.py에서 분봉 시작 timestamp 확인하여 예측 시각 +1분 변환; 체결 원시 시각은 변경하지 않음. 예측 토글은 선만 끄며 축 유지. 예측 feed 지연·실패와 별개로 기준선 표시 가능. 24시간에서는 미래 구간이 좁으므로 상단 1시간 선택 가능. 오차/학습 그래프는 독립 연구 축 유지.
- PASS: JS 파싱, 1/2/24시간 공통 범위, 300/375/800/1200px 눈금·여백, 30분 기준, 최신 미검증 제외, 예측 open→close, 미래 미확정 가격 제외, HTML 연결. PENDING: 실제 게시/브라우저 및 실데이터 렌더링. 사용자 AWS 작업 없음, 거래 및 장부 변경 없음. 자체평가 GOOD(원인 해소·기존 모듈 재사용), PENDING(실제 렌더링). 개발원칙 예습 및 복습.

## 2026-12-16 KST — 상단 실제 가격/예측 가격 겹쳐 보기
- 개발원칙 예습·복습. 기존 공통 시간축·prediction-monitor·zeroReference·lineSegments 및 기존 실제 지정가 이벤트를 재사용. 상단 가격 차트에 상승/하락 예측(녹색/적색 점선), V30=0 기준선(주황 점선), 예상 교차 원을 기본 표시. 상단 독립 토글로 끌 수 있음. 30분 선택 시 얇은 1분 실제 가격 비교선도 표시해 분 단위 예측과 비교; 1분 선택 시 기존 실제 가격선 하나만 사용. 기존 하단 상세 그래프 유지.
- 코인/기준 시각 불일치 snapshot 거부. 예측 예약별 경로 분리, 누락 구간 연결 금지, 실제 가격과 예측을 구분하고 미래 예측을 실제 체결로 표시하지 않음. 기존 예측 feed 재사용, 추가 네트워크/AWS 작업 없음. 조회 실패/지연과 직전 자료 명시.
- PASS: 변경 JS 구문, synthetic snapshot 코인/기준 시각 분리, 예약별/분 누락 분리, 미래 예약 제외, 빈 입력, HTML 제어 연결. PENDING: 실제 브라우저 및 Pages 배포 확인. 자체평가 GOOD(기존 모듈 재사용 및 최소 범위), PENDING(실제 화면). 자동매매·장부·기존 데이터 변경 없음.

## 2026-12-16 KST — 첫 화면 기본 조회 3시간
- 사용자 요청에 따라 기존 index.html의 조회 범위 선택/숨은 버튼 및 digitalx-dashboard.js 초기 hours를 24→3으로 일치시킴. 공통 시간축 재사용: 과거 3시간 + 기준 분봉 이후 30분. 1~24시간 선택, 오버레이, 하단 연동 및 자동매매 유지. 변경 JS URL 캐시 버전 갱신.
- PASS: HTML 기본값/aria/JS 초기값 일치, 기존 24개 옵션 유지, JS 구문, 기존 alignedTimeWindow의 3시간+30분 경계 확인. PENDING: 실제 Pages 배포 및 브라우저 첫 화면 확인. 자체평가 GOOD(최소 변경), PENDING(실제 화면). 개발원칙 예습·복습, AWS 작업 없음.

### 기본 3시간 게시 재확인
- 2026-12-16 KST: 사용자 화면에는 24시간이 남아 있어 main 재확인. 커밋 87f13645a9a8858498f00303fa87cdb4c76608f5의 index.html 기본 selected=3, 숨은 data-hours=3 aria-pressed=true, JS hours=3 모두 유지. 기존 PASS 반복이나 소스 재수정 불필요.
- GitHub Pages build and deployment [실행 기록](https://github.com/kshvac/kshvac.github.io/actions/runs/49817445871)에서 동일 커밋 completed/success 확인(PASS). 사용자의 실제 브라우저에 새 HTML/JS가 수신됐는지는 PENDING; 캐시 또는 게시 시차는 가능성이지 확정 원인이 아님. 새 쿼리 주소/강력 새로고침으로 확인. 자동매매 및 AWS 변경 없음. 개발원칙 예습·복습.
