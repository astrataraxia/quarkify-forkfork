# Quarkify — AI 에이전트 작업 지침서

Quarkify는 AI 코딩 에이전트가 최소 토큰으로 코드베이스 구조를 파악하고, 심볼·호출 그래프를 추적하며, 필요한 줄만 정확히 읽도록 만든 무의존 로컬 정적 위상 분석 도구입니다.

## 1회 전역 설치 (타깃 저장소 무오염)

```bash
npm link          # 전역 `quarkify` CLI 심볼릭 링크 등록
quarkify setup    # skills/analyze를 전역 에이전트 스킬 디렉터리(agy/claude/codex)에 링크
```

`npm link`와 `quarkify setup` 모두 심볼릭 링크 방식이므로 이 저장소를 수정·푸시하면 모든 프로젝트에 즉시 반영됩니다. `.quarkify-manifest.json`에 `quarkify.mjs`와 `src/**/*.mjs`의 `engineHash`가 기록되어 파서 업데이트 시 구 캐시가 자동 무효화됩니다.

## 타깃 저장소에서 AI 사용법

- `quarkify map [--top N] [--include-tests]` — 모듈·진입점·PageRank 핵심 허브·Cross-Module 브리지·역할 요약 (프로덕션 우선, 테스트 분리)
- `quarkify focus <query> [--budget N] [--depth N]` — 연결 그래프·중심성 기반으로 지금 읽어야 할 최소 라인 구간 세트 제안
- `quarkify find <query> [--kind k] [--role r]` — 심볼 위치(`file:Lstart-end`) 및 호출 빈도 검색
- `quarkify refs <Container.Name|Name>` — 1-hop 호출 대상(`calls`)과 역호출자(`called_by`)의 `file:Lstart-end` 출력
- `quarkify blast <Container.Name|Name> [--depth N] [--direction reverse|forward|both]` — N-hop 영향 범위, 영향 진입점 및 실행할 테스트 추천
- `quarkify path <FromSymbol> <ToSymbol> [--depth N] [--undirected]` — 두 심볼 간 최단 호출 연결 경로 추적
- `quarkify delta [baseRef]` — Git 기준 커밋 대비 추가/삭제된 연결(엣지), 결합도 변화, 추천 테스트 요약
- `quarkify role [roleName]` — 역할 분포 또는 특정 역할 심볼 목록
- `quarkify read <Container.Name|file:Lstart-end> [--context N]` — 해당 심볼의 라인 구간만 출력
- `quarkify open [--print]` — `<repo>/.quarkify/output/index.html` 브라우저 실행 또는 경로 출력
- `quarkify sync [--full] [--depth symbol|stmt] [--index-only] [--strict-coverage]` — 명시적 빌드
- `quarkify hook <install|uninstall>` — 선택적 Git 훅 자동 갱신

모든 산출물은 `<targetRepo>/.quarkify/` 내부에만 생성되며 내부 `.quarkify/.gitignore`(`*`)로 대상 저장소의 `git status`를 오염시키지 않습니다.

## 이 저장소 개발 및 검증 규칙

- 핵심 주력 언어: **C#, TypeScript/JavaScript, Python, Rust, Go** (기존 Ruby/Java/Zig/C++/Metal/PTX/ELF 하위 호환 유지)
- 코어 엔진: `quarkify.mjs`, 공용 모듈: `src/`, 전역 CLI: `bin/quarkify.mjs`, 탐색기: `skills/analyze/scripts/analyze.mjs`
- 새 버그나 누락 심볼 발견 시 반드시 `test/`에 최소 재현 테스트를 먼저 추가한 뒤 수정
- 검증 명령:
  - `npm test`
  - `npm run verify:corpus` (또는 `QUARKIFY_CORPUS=<repo1>,<repo2> npm run verify:corpus`)
  - `quarkify sync --full --strict-coverage <repo>`
