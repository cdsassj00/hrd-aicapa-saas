import { createRoot } from "react-dom/client";
import "./index.css";

const root = createRoot(document.getElementById("root")!);

// 공개 체험(/demo)은 실제 화면을 가짜 데이터로 띄우는 별도 앱이다(src/demo/DemoApp).
// 같은 페이지 안에서 실제 앱과 섞이지 않게 진입 시점에 갈라 놓는다.
if (window.location.pathname === "/demo" || window.location.pathname.startsWith("/demo/")) {
  import("./demo/DemoApp").then(({ default: DemoApp }) => root.render(<DemoApp />));
} else {
  import("./App.tsx").then(({ default: App }) => root.render(<App />));
}
