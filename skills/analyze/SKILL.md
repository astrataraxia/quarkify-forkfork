---
name: analyze
description: Quarkify CLI(`quarkify map`, `find`, `refs`, `role`, `read`, `open`)로 로컬 코드베이스의 구조, 심볼, 호출 그래프를 빠르게 탐색합니다. 파일 전체를 읽거나 광범위한 grep을 돌리기 전에 아키텍처 파악, 심볼 위치 탐색, 수정 영향 범위(호출자/피호출자) 추적, 오프라인 HTML 뷰어 생성 시 사용하세요.
---

# Quarkify — AI 코드베이스 탐색 가이드

타깃 저장소 루트에서 `quarkify` 명령을 직접 실행하세요. 모든 조회 명령은 필요 시 `.quarkify/`를 자동 증분 갱신하며(변경 없을 때 ~40~70ms), 모든 산출물은 `<repo>/.quarkify/` 안에만 격리됩니다. `.quarkify/`는 절대 수정하거나 커밋하지 마세요.

## 표준 4단계 탐색 워크플로 (토큰 최소화)

1. **전체 지도 먼저 확인**:
   ```bash
   quarkify map
   ```
   모듈 구조, 진입점, 핵심 피호출 허브(`calledBy`), 핵심 오케스트레이터(`calls`), 역할 분포를 프로덕션 코드 중심으로 요약합니다(테스트 포함 시 `--include-tests`).
2. **심볼 또는 역할로 좁히기**:
   ```bash
   quarkify find <검색어> [--kind fn|class|record|struct|trait|type_alias] [--role <역할>]
   quarkify role [web_endpoint|data_access|background_job|external_io|...]
   ```
3. **수정 전 영향 범위 추적**:
   ```bash
   quarkify refs <Container.Symbol|Symbol>
   ```
   호출 대상(`calls`)과 역호출자(`called_by`)의 정확한 `file:Lstart-end` 위치를 한 번에 출력합니다.
4. **필요한 심볼 라인만 부분 읽기** (불필요한 전체 파일 읽기 금지):
   ```bash
   quarkify read <Container.Symbol|file:Lstart-end> [--context 5]
   ```
5. **시각화 HTML 뷰어** (사용자가 시각적 확인을 요청할 때만 실행):
   ```bash
   quarkify open          # .quarkify/output/index.html 브라우저 실행
   quarkify open --print  # 경로와 file:// URL만 출력
   ```

## 보조 옵션 및 폴백

- `quarkify`가 `$PATH`에 없는 환경에서는 `node <skill-directory>/scripts/analyze.mjs "<repository-root>"`를 실행하고 `.quarkify/output/symbols.tsv`와 `ai_context_guide.txt`를 확인하세요.
- 반복 조회 시 동기화 검사를 건너뛰려면 `--no-sync`를 붙이세요.
- 대형 저장소에서 인덱스만 빠르게 만들 때는 `quarkify sync --index-only`, 전체 재빌드·구문 트리·커버리지 검증이 필요할 때는 `quarkify sync --full` / `--depth stmt` / `--strict-coverage`를 사용하세요.
- 분석은 항상 로컬에서만 수행하며, 타깃 저장소의 설정 스크립트를 임의로 실행하거나 소스를 외부로 전송하지 마세요.
