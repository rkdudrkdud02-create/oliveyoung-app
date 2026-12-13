# 올영 중국어 타이쿤

올리브영 매장 응대 중국어(口语)를 타이쿤 게임으로 연습하는 개인용 웹앱 (폰 세로 화면 전용).

- 빌드 없는 정적 사이트 (HTML/CSS/JS). 서버 없음.
- 데이터(설정·API 키·학습노트·단어장)는 모두 브라우저(localStorage / IndexedDB)에만 저장.
- 손님 AI: Gemini Live (`gemini-4-live` → 안 되면 `gemini-3.8-live`), 채점: Gemma 4 (`gemma-4-26b-a4b-it` / `gemma-4-31b-it`).
- API 키는 코드에 없음. 앱의 설정 화면에서 입력.

## Mac에서 실행
```
cd oliveyoung-app
python3 -m http.server 8000
```
→ Chrome에서 http://localhost:8000

## 폰에서 쓰기
마이크는 HTTPS에서만 동작 → GitHub Pages로 배포 (Settings › Pages › main 브랜치 / root).
