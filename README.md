# PIKLE ARCADE

> 세 개의 차원, 세 개의 플래그십 — 설치도 로그인도 없이 브라우저에서 바로 플레이하는 웹 게임 아케이드.

## ▶ 바로 플레이

| 게임 | 차원 | 링크 |
|---|---|---|
| **EMBERFALL: 재의 왕관** | `2D` | https://bodohorwat.github.io/pikle-arcade/games/emberfall/ |
| **TINY ORBIT: 작은 행성의 정원사** | `3D` | https://bodohorwat.github.io/pikle-arcade/games/tiny-orbit/ |
| **PAPER SKY: 종이 하늘의 배** | `2.5D` | https://bodohorwat.github.io/pikle-arcade/games/paper-sky/ |
| **PIKLE ARCADE 런처** | — | https://bodohorwat.github.io/pikle-arcade/ |

각 게임은 `index.html` 하나로 시작하는 **무빌드 ES Modules** 정적 사이트입니다. 외부 CDN·폰트·서버가 필요 없고, GitHub Pages(`main / root`)에서 그대로 서빙됩니다.

---

## 게임 소개

### EMBERFALL: 재의 왕관 — `2D`
수묵+불씨 패링 액션 보스러시. 주홍 삿갓의 **불씨 기사**가 잿빛 갑주 거인 **재의 문지기, 회혼**의 일격을 패링해 시간을 멈추고, 반사 불꽃으로 자세를 무너뜨려 처형합니다. Canvas2D + 절차적 Web Audio, 보스 1체(2페이즈).
- 조작: `A`/`D` 이동 · `Space` 점프 · `J` 약 · `K` 강 · `L` 패링(홀드 가드) · `Shift` 대시 · `Esc` 일시정지
- 모바일: 가로 화면 터치 버튼(◀ ▶ / 대시·점프·강·약·패링)

### TINY ORBIT: 작은 행성의 정원사 — `3D`
구면 중력 3D 퍼즐 플랫포머. 세 개의 작은 행성(이끼 행성 → 황혼 정원 → 별의 핵심)을 뛰어다니며 **마른 별씨앗**을 모아 심고, **빛뿌리 다리**와 **중력 도약 링**으로 다음 행성으로 궤도 도약합니다. Three.js r170(로컬 벤더) + WebGL2 셰이더 + glTF 정원사.
- 조작: `W`/`A`/`S`/`D` 이동 · `Space` 점프·별빛 부유 · `E` 심기·도약 · `R` 행성 리셋 · `Esc` 일시정지
- 모바일: 가상 조이스틱 + 점프 / 심기·도약 버튼

### PAPER SKY: 종이 하늘의 배 — `2.5D`
2.5D 하이브리드 종이 비행 어드벤처. 구름 바다 위 종이 한지 하늘을 종이비행선으로 날아, 세 섬의 **종이 문**과 **상승기류**를 지나 **등불 탑**에 불을 밝힙니다. Three.js r170 3D 무대 위에 2D 종이 컷아웃 빌보드 레이어를 겹친 디오라마 구성.
- 조작: `W`/`A`/`S`/`D` 조종 · `Space`/`Shift` 바람 가속 · `R` 섬 재출발 · `Esc` 일시정지 · `M` 음소거
- 모바일: 가상 조이스틱(좌우 선회·상하 피치) + **바람** 버튼

---

## 로컬 실행

```bash
# 저장소 루트에서
python3 -m http.server 8080
# 브라우저에서 http://localhost:8080/ 열기
```

ES Modules + import map을 쓰므로 `file://`로 직접 여는 대신 정적 HTTP 서버나 GitHub Pages로 여세요.

## 폴더 구조

```text
.
├── index.html              # PIKLE ARCADE 런처 (3개 플래그십 허브)
├── styles.css              # 런처 스타일
├── thumbs/                 # 런처 카드 썸네일 (webp)
├── games/
│   ├── emberfall/          # 2D  — index.html · styles.css · src/ · assets/
│   ├── tiny-orbit/         # 3D  — index.html · styles.css · src/ · assets/ · vendor/
│   └── paper-sky/          # 2.5D — index.html · styles.css · src/ · assets/ · vendor/
└── .nojekyll               # GitHub Pages 정적 서빙
```

## 라이선스 · 출처

- 게임 코드·아트: Pickle 게임 스튜디오 자체 제작물.
- `games/tiny-orbit/vendor/`, `games/paper-sky/vendor/`: [three.js r170](https://threejs.org) — MIT License (`THREE-LICENSE.txt` 그대로 포함).
- 외부 폰트·CDN·음원 파일 없음 (사운드는 전부 절차적 Web Audio).
