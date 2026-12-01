// 예전 GitHub Pages 주소(cheong4.github.io)로 들어오면 같은 경로의 cheong4.com 으로 보냅니다.
// cheong4.com 에서는 아무 일도 하지 않습니다.
if (location.hostname === "cheong4.github.io") {
  location.replace("https://cheong4.com" + location.pathname + location.search + location.hash);
}
