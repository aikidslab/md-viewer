#!/bin/bash
# MD Viewer 실행 허용 도우미
# macOS 보안(Gatekeeper) 때문에 앱이 열리지 않을 때 이 파일을 실행하세요.
echo ""
echo "🔧 MD Viewer 실행 허용 처리 중..."
echo ""

APP="/Applications/MD Viewer.app"

if [ ! -d "$APP" ]; then
  echo "⚠️  먼저 MD Viewer를 '응용 프로그램' 폴더로 드래그해서 복사해주세요."
  echo "   (dmg 창에서 왼쪽 앱 아이콘을 오른쪽 폴더로 끌어다 놓기)"
  echo ""
  read -n 1 -s -r -p "아무 키나 누르면 창이 닫힙니다..."
  exit 1
fi

xattr -cr "$APP" 2>/dev/null

echo "✅ 완료! MD Viewer를 실행합니다."
echo "   이제부터는 md 파일을 더블클릭하면 바로 열립니다."
echo ""
open "$APP"
sleep 1
