# MCP Implementation Status

Cập nhật: 2026-11-13. Đây là tình trạng mã và phạm vi kiểm chứng; **không phải tuyên bố đã nghiệm thu toàn bộ kế hoạch**.

## Đã triển khai trong mã

| Phase | Tình trạng hiện tại | Bằng chứng trong repository |
|---|---|---|
| M0 — baseline | Harness và regression được kiểm tra; runtime snapshot, local health và diagnostic report đã được xác minh. Regression HTTP cho GET/POST `/api/metrics` và `/api/rules`, cùng dashboard/proxy checks, được bổ sung trong lần audit này. | `mcp-system-monitor/tests/`, `package.json`, test Node.js. |
| M1 — safe core | Registry/schema validation, executor giới hạn concurrency/timeout, metadata-only audit mới, auth HTTP, Host/Origin checks, loopback mặc định và Streamable HTTP `/mcp`. | `src/config.js`, `src/security/`, `src/tools/`, `src/transports/http.js`, `tests/core.test.js`. |
| M2 — diagnostics | Snapshot, health checks cho endpoint local cấu hình, process metadata tùy chọn và report có evidence/limitations. | `src/collectors/`, `src/diagnostics/report.js`, `src/tools/registry.js`. |
| M3 — history/alerts | Sampling opt-in, history tối đa 24 giờ, rule/event persistence, retention và giới hạn dung lượng DB/WAL. | `src/metrics/`, `src/alerts/`, `tests/alerts.test.js`, `tests/storage.test.js`. |
| M4 — UI | Có MCP/API dashboard, metrics/history/alerts/rules, report/export và proxy server-side của Web UI. Phần xác minh giao diện đầy đủ còn mở. | `src/transports/http.js`, `web-ui/src/app/api/mcp/`, `web-ui/src/app/dashboard/`. |
| M5 — compatibility/release | Launcher/docs được cập nhật; HTTP SDK transport và portable stdio config có trong mã. Release verification chưa hoàn tất. | `run.bat`, `mcp-servers.json`, MCP SDK transport test. |

## Giới hạn được giữ có chủ ý

- Mutation tools `open_edge`, `open_app`, `kill_process` và clipboard tool `get_clipboard` bị vô hiệu hóa vĩnh viễn trong phạm vi kế hoạch hiện tại. Không có confirmation flow được triển khai; không được hiểu lời nói trong prompt là xác nhận. Muốn bật lại là một thay đổi phạm vi/bảo mật riêng, không phải gap cần lấp trong launcher này.
- Launchers và UI vẫn local-only. Chúng không bật LAN, firewall hay public tunnel.
- Metrics sampling tắt mặc định. Sampling có thể bật trong dashboard; alert evaluation cần `MCP_ALERTS_ENABLED=true` lúc server khởi động.

## Chưa nghiệm thu

- Chưa chạy MCP Inspector. Test dùng MCP SDK client trong `tests/core.test.js` kiểm tra initialize/list/call cho Streamable HTTP; đó **không phải** MCP Inspector và không thay thế bước Inspector.
- Chưa chạy Windows integration thực tế. Windows adapter hiện được kiểm tra bằng mock trong test; chưa xác nhận PowerShell/collector trên máy Windows khi vận hành.
- Chưa chạy load smoke 30 phút hoặc ghi RAM, DB/WAL, latency p50/p95.
- Chưa hoàn tất regression/e2e toàn UI, offline disconnect và acceptance matrix trong `NEW_FEATURE.md`.
- Không có kết quả benchmark hay kiểm chứng tải để khẳng định mục tiêu latency/retention của kế hoạch.

## Audit runtime

- Root cause của xung đột cổng: Docker service `vattu-service` chiếm cổng 3001; MCP HTTP được chuyển sang 3011. Sau khi đổi cổng, snapshot, local health và diagnostic report đã được kiểm tra khi chạy.
- Probe chỉ đọc tại `http://127.0.0.1:3003/api/mcp` trả HTTP 200, `status: connected` và 9 tools. Probe dùng GET; không bật/tắt sampler hoặc ghi rule.
- `server.js` còn khối triển khai legacy nằm trong `if (false)`, nên không chạy; khối này không được xóa trong audit.
- Trước khi thêm regression mới, kết quả nền là 19 test core+storage và 56 test Web UI. Đây là số liệu trước lần cập nhật này, không phải tổng số test hiện tại.
- Acceptance còn mở: load smoke 30 phút và xác nhận bằng MCP Inspector. Test SDK hiện có không thay thế Inspector.

Test HTTP mới dùng sampler/store giả lập; không sửa trạng thái sampler persistent. Các mục acceptance chưa chạy vẫn chưa được nghiệm thu.
