# 📈 KIS Stock Tracker

한국투자증권(KIS) Open API의 **내 잔고**를 기준으로 국내·해외 주식 등락과 자산 추이를 선형 차트로 보는 모바일 웹앱입니다.

- **라이브**: https://janghoonlee.github.io/kis-stock-tracker/
- **프론트**: GitHub Pages (정적 HTML/CSS/JS, 순수 SVG 차트)
- **백엔드**: Supabase Edge Function `kis-proxy` (KIS API CORS·키 보관 프록시) + Postgres 스냅샷

## 화면

| 영역 | 내용 |
|---|---|
| 요약 카드 | 총 평가금액(원화 통합), 오늘 등락, 누적 평가손익·수익률, 예수금, 적용 환율 |
| 선형 차트 | 평가금액 / 수익률 전환, 오늘·1주·1개월·전체, 터치 툴팁 |
| 보유 종목 | 전체 / 국내 / 해외 탭, 평가금액·일간등락·수익률 정렬, 해외 종목은 외화 평가액과 원화 환산액 동시 표시 |
| 설정 | Supabase URL·Anon Key·앱 토큰, KIS App Key·Secret·계좌번호(8-2), 실전/모의 |

KIS API 키를 넣기 전에는 **샘플 미리보기 모드**로 실제 화면을 그대로 볼 수 있습니다.

## 동작 방식

1. 브라우저가 Supabase Edge Function(`kis-proxy`)에 `x-app-token`과 함께 요청합니다.
2. 함수는 KIS OAuth 토큰을 캐시(`kis_tokens`)하고 국내주식 잔고(`TTTC8434R` / 모의 `VTTC8434R`)와 해외주식 잔고(`TTTS3012R` / 모의 `VTTS3012R`, NASD·NYSE·AMEX)를 조회합니다.
3. 해외 종목의 일간 등락률은 해외 현재가(`HHDFS00000300`)로 보완하고, USD/KRW 환율은 캐시(`fx_rates`)된 시세로 원화 환산합니다.
4. 조회할 때마다 `portfolio_snapshots`에 스냅샷이 쌓여 선형 추이 그래프가 됩니다.
5. App Key·Secret·계좌번호는 `kis_credentials`에만 저장되고 RLS로 브라우저에서 차단됩니다(서비스 롤만 접근).

## Supabase 설정

1. SQL Editor에서 [`supabase/schema.sql`](supabase/schema.sql) 전체 실행
2. Edge Function 배포

```bash
supabase functions deploy kis-proxy --project-ref <PROJECT_REF> --no-verify-jwt
```

`--no-verify-jwt`를 쓰는 이유: 앱은 Supabase 로그인 없이 `anon` 키 + 자체 앱 토큰으로 호출합니다. 함수가 `x-app-token`을 직접 검증합니다.

## 사용

1. 사이트 우측 상단 ⚙ → Supabase Project URL / Anon Key 입력 (앱 토큰은 자동 생성)
2. KIS Developers(https://apiportal.koreainvestment.com)에서 App Key·App Secret 발급, 계좌번호 앞 8자리·뒤 2자리 입력
3. 저장 → 실제 잔고가 표시되고, 새로고침할 때마다 추이 스냅샷이 쌓입니다.

## 주의

- KIS Open API는 계좌·앱키별 호출 제한이 있습니다. 과도한 새로고침은 피하세요.
- 표시되는 시세는 조회 시점 기준이며 투자 권유가 아닙니다.
