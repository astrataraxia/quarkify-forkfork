# Quarkify v2.0.0

**AI 코딩 에이전트를 위한 무의존(Zero-Dependency) 로컬 정적 코드 위상 분석 엔진 & CLI**

Quarkify는 소스 코드를 외부로 전송하거나 서버를 띄우지 않고, 로컬에서 빠르게 **프로젝트 지도(`map`), 심볼 검색(`find`), 호출 그래프(`refs`), 부분 코드 읽기(`read`), 오프라인 HTML 뷰어(`open`)**를 제공합니다.

> **핵심 설계 원칙**
> - **내 PC에 딱 1회 전역 설치**: 타깃 프로젝트에 설정 파일이나 소스를 복사할 필요가 없습니다.
> - **타깃 저장소 무오염**: 모든 산출물은 `<프로젝트>/.quarkify/` 안에만 생성되며, 내부 `.quarkify/.gitignore`(`*`)로 `git status`를 깨끗하게 유지합니다.
> - **자동 증분 갱신 & 자동 캐시 무효화**: 변경이 없을 때는 ~40~70ms 만에 인프로세스 응답하고, 이 저장소의 파서를 업데이트하면 `engineHash`로 구 캐시를 자동 무효화합니다.

---

## 1. 1회 전역 설치 (요구사항: Node.js >= 22.12.0)

```bash
git clone https://github.com/astrataraxia/quarkify-forkfork.git
cd quarkify-forkfork

npm link          # 전역 `quarkify` CLI 심볼릭 링크 설치
quarkify setup    # AI 에이전트 전역 스킬 심볼릭 링크 연결 (Antigravity / Claude / Codex)
```

`npm link`와 `quarkify setup` 모두 심볼릭 링크로 연결되므로, 이후 이 저장소에서 `git pull`하거나 코드를 수정하면 **재설치 없이 모든 프로젝트에 즉시 반영**됩니다.

---

## 2. AI 에이전트 표준 사용 흐름

어느 프로젝트 루트에서든 바로 실행합니다. 모든 조회 명령은 필요 시 `.quarkify/`를 자동으로 증분 갱신합니다.

```bash
# 1) 프로젝트 전체 구조 파악 (모듈, 진입점, PageRank 핵심 흐름, Cross-Module 브리지, 역할 분포)
quarkify map
quarkify map --top 5
quarkify map --include-tests

# 2) 작업 대상 주변의 '최소 읽기 세트' 제안 (연결 거리 + PageRank + 브리지 기반)
quarkify focus CollectAsync --budget 8

# 3) 심볼 검색 (정확한 파일:라인 범위, 역할, calls/calledBy 수 출력)
quarkify find CollectAsync
quarkify find route --role web_endpoint --kind fn

# 4) 수정 전 영향 범위 & 연결 경로 추적 (1-hop refs / N-hop blast + 테스트 추천 / 최단 경로 path)
quarkify refs FavoriteEndpoints.GuardWriteAsync
quarkify blast FavoriteEndpoints.GuardWriteAsync --depth 3
quarkify path FavoriteEndpoints.GetFavorites Store.LoadAsync

# 5) 수정 후 연결 구조 변화 점검 (Git 기준 커밋 대비 신규/제거 엣지, 결합도 증감, 추천 테스트)
quarkify delta
quarkify delta main

# 6) 역할별 심볼 조회
quarkify role
quarkify role data_access

# 7) 파일 전체를 읽지 않고 해당 심볼 라인 구간만 읽기
quarkify read StatusModel.PillFor
quarkify read src/lib/server/db.ts:L48-59 --context 3

# 8) 오프라인 HTML 위상 뷰어 열기 / 경로만 출력
quarkify open
quarkify open --print
```

### 추가 CLI 옵션

```bash
# 명시적 빌드 / 전체 재빌드 / 구문 트리 깊이 / 엄격 커버리지 검사
quarkify sync [--full] [--depth symbol|stmt] [--strict-coverage]

# 대형 저장소용 초경량 모드 (심볼릭 링크·HTML 생략, symbols.tsv + graph.json만 생성)
# 이후 `quarkify open` 실행 시 HTML 뷰어를 지연 생성
quarkify sync --index-only

# 이미 최신 인덱스일 때 동기화 검사 생략 (반복 조회 시 ~30ms)
quarkify find <query> --no-sync

# 선택적 Git 훅 자동 갱신 설치 / 제거
quarkify hook install
quarkify hook uninstall

# 전역 에이전트 스킬 연결 / 해제
quarkify setup [--targets agy,claude,codex] [--uninstall]
```

---

## 3. 지원 언어

### 핵심 주력 언어 5종 (`--strict-coverage` 100% + 단위 테스트 검증)
| 언어 | 확장자 | 주요 지원 기능 |
| :--- | :--- | :--- |
| **C#** | `.cs` | 파일 범위 namespace, `class`/`record`/`record struct`/`interface`/`enum`/`delegate`, primary constructor 필드·DI 의존성 추출, 중첩 제네릭·튜플 반환 타입, 어트리뷰트, 오버로드, raw/verbatim/interpolated 문자열, Razor PageModel 역할 분류 |
| **TypeScript / JavaScript** | `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs` | `class`/`interface`/`enum`/`type_alias`, `#private` 메서드·호출, HOC 래핑(`memo(function ...)` 등), TSX JSX 닫는 태그 안전 마스킹, React `<Component />` 렌더 호출 엣지, 상대 경로 `import` 해석 |
| **Python** | `.py` | 들여쓰기 기반 AST, 클래스/함수/데코레이터, FastAPI/Flask/Django 라우트 데코레이터(`@app.get` 등) → `web_endpoint` 자동 분류, `from ... import ...` 호출 해석 |
| **Rust** | `.rs` | `struct`/`enum`/`trait`/`impl`/`mod`/`type`/`fn`, `#[...]` 어트리뷰트, 구조체 필드, raw string(`r#"..."#`), 라이프타임(`'a`) 안전 마스킹 |
| **Go** | `.go` | `struct`/`interface`/`type`, 일반 함수 및 리시버 메서드(`func (s *Store) Fetch`), 구조체 필드, backtick raw string, `*_test.go` 테스트 자동 분리 |

> 그 외 기존 호환 파서(Ruby, Java, Zig, C/C++, CUDA, Metal, Objective-C, PTX, ELF 바이너리)도 그대로 유지됩니다.

---

## 4. `.quarkify/` 산출물 구조

대상 프로젝트의 `<프로젝트>/.quarkify/` 내부에만 아래 파일이 생성됩니다:

```text
.quarkify/
├─ .gitignore                 # 내용: `*` (대상 저장소의 git status 오염 방지)
├─ config.json                # 자동 생성 분석 설정
└─ output/
   ├─ symbols.tsv             # 전체 심볼 색인 (file, lines, kind, container, name, role, calls, called_by, quark_path)
   ├─ graph.json              # 호출 그래프 경량 JSON 색인 (`quarkify refs` 고속 조회용)
   ├─ ai_context_guide.txt    # 프로젝트별 동적 요약 브리핑 (역할 분포, 핵심 허브, 추천 CLI)
   ├─ index.html              # 오프라인 단일 파일 Canvas 위상 뷰어 (테스트 숨김 토글, read 명령 복사)
   ├─ .quarkify-manifest.json # `engineHash` + `mtimeMs/size` + `sha256` 2단계 증분 캐시
   ├─ quark/                  # 심볼 트리 (`loc__L<start>-<end>`, `field__*`, `calls/`, `called_by/`)
   ├─ _mirror/                # `by_kind/`, `by_role/`, `by_file/` 상대 심볼릭 링크
   └─ _axon/                  # `calls/`, `called_by/` 전역 호출 그래프 심볼릭 링크
```

---

## 5. 개발 · 테스트 · 지속적 검증

```text
quarkify.mjs                  # 코어 분석 엔진 (ESM, 외부 런타임 의존성 0개)
bin/quarkify.mjs              # AI 전용 전역 CLI
skills/analyze/               # AI 에이전트 스킬 정의 및 저장소 탐색기
src/
├─ engine-hash.mjs            # 엔진 전체 해시 계산 (자동 캐시 무효화)
└─ parsers/strip.mjs          # 언어별 주석·문자열·제네릭 마스킹 모듈
scripts/verify-corpus.mjs     # 실전 로컬 저장소 회귀·속도 벤치마크 하네스
test/                         # Node 내장 테스트 스위트 (`node --test`)
```

```bash
# 단위 테스트 전체 실행
npm test

# 실전 로컬 저장소 일괄 검증 (커버리지 100%, 속도, 심볼릭 링크, git 무오염)
QUARKIFY_CORPUS=/path/to/repo1,/path/to/repo2 npm run verify:corpus
```

GitHub Actions([.github/workflows/ci.yml](.github/workflows/ci.yml))가 `main` 푸시 및 PR마다 Node 22/24 환경에서 `npm test`와 자체 `--strict-coverage` 검증을 자동 실행합니다.

---

## 라이선스

Apache-2.0 ([LICENSE](LICENSE), [NOTICE](NOTICE) 참조). 원 프로젝트 [teamjupiter/quarkify](https://github.com/companyjupiter/quarkify)에서 포크해 AI 에이전트 실전 사용성 중심으로 개편했습니다.
