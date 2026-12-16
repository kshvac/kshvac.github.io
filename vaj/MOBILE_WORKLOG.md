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
