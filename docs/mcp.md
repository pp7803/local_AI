# Hướng Dẫn Model Context Protocol (MCP) & Điều Khiển Máy Tính

> **Cảnh báo an toàn: các hướng dẫn kết nối LAN và gọi HTTP trực tiếp bên dưới
> là tài liệu legacy, không phải khuyến nghị sử dụng hiện tại. MCP legacy trên
> cổng 3001 không có xác thực khi được gọi trực tiếp ngoài proxy Web UI; các
> endpoint `/call` có thể thực thi công cụ trên máy chủ. Không bind/mở dịch vụ
> này ra LAN hoặc Internet và không chạy các ví dụ gọi trực tiếp bên dưới. Chỉ
> xem các lệnh cũ như nội dung lịch sử cho đến khi kế hoạch bảo mật MCP (M1/M2,
> gồm xác thực, phân quyền/xác nhận và kiểm soát network) được triển khai và
> kiểm chứng. Công việc cải thiện AI chưa bảo vệ MCP legacy này.**

Tài liệu hướng dẫn kết nối MCP Server trên cổng 3001, các công cụ điều khiển hệ thống và cấu hình định danh AI.

---

## 1. Cơ Chế Kết Nối MCP Trên Giao Diện Web UI

Hệ thống **không tự động kết nối ngầm** MCP Server để đảm bảo an toàn và quyền kiểm soát cho người dùng. Bạn sẽ tự nhập URL để kích hoạt:

1. Mở giao diện chat tại: `http://127.0.0.1:3111` (chỉ trên máy local).
2. Nhấp vào mục **`MCP`** ở menu bên trái (khi chưa kết nối sẽ có trạng thái `⚪ Chưa kết nối`).
3. Nhập địa chỉ MCP Server:
   - Nếu chạy trên máy hiện tại: `http://127.0.0.1:3001` (hoặc `http://localhost:3001`).
   - Nếu gọi từ máy khác trong mạng LAN: `http://<IP-LAN-của-máy-chủ>:3001`.
4. Nhấn nút **`Kết nối`**:
   - Khi kết nối thành công, huy hiệu sẽ chuyển sang `🟢 Connected (4 tools)`.
  # MCP Local System Monitor

  MCP cung cấp chẩn đoán chỉ đọc cho máy đang chạy ứng dụng. Luồng mặc định trong launcher là HTTP có xác thực trên loopback; không mở LAN, firewall, tunnel hoặc Internet.

  ## Khởi động và kết nối

  - `run.bat` hoặc `run.bat all`: chạy MCP HTTP, llama-server và Web UI. MCP dùng `--http`, lắng nghe `127.0.0.1:3011` theo mặc định (`MCP_PORT` có thể override); AI/UI lần lượt dùng cổng `3002` và `3111`.
  - `run.bat mcp`: chỉ chạy MCP HTTP có xác thực.
  - MCP client chạy stdio có thể dùng [mcp-servers.json](../mcp-servers.json). Cấu hình giữ dạng `mcpServers`, gọi `node` với đường dẫn tương đối trong workspace và đặt `cwd` là `${workspaceFolder}`. Không truyền `--http`; transport mặc định của server là stdio.
  - Web UI chỉ dùng MCP sau khi người dùng tự thêm qua địa chỉ (URL) ở trang `/mcp`; không có máy chủ nào được nối sẵn. Tối đa 8 máy chủ, lưu ở `.local/mcp-servers.json` (server-side; tự chuyển từ `.local/mcp-connection.json` cũ). Với MCP chuẩn (`.../mcp`) có thể chọn **OAuth**: Web UI đăng ký client động, chuyển tới trang `/authorize` của máy chủ, nhận mã qua `/api/mcp/oauth/callback` (PKCE) rồi lưu token ở phía máy chủ TestAI. Hoặc chọn **Key** / **Không xác thực**. Trình duyệt không bao giờ nhận lại key hay token. Mỗi máy chủ có thể có **Instruction** và **Context** (tối đa vài nghìn ký tự) đưa vào prompt, cùng `instructions` máy chủ tự khai báo khi khởi tạo. UI và launcher chỉ bind loopback.

  Server tự tạo token ngẫu nhiên tại `.local/mcp-token`; Next.js đọc cùng file ở server-side. Không in token vào log, prompt, URL hay tài liệu. Các API MCP ngoài health endpoint yêu cầu `Authorization: Bearer <token>`. Endpoint Streamable HTTP là `/mcp`; `/tools`, `/call` và `/api/*` là HTTP compatibility/dashboard APIs có xác thực, không phải thay thế cho MCP client chuẩn. `/health` chỉ báo tình trạng tiến trình, không xác nhận tool đã xác thực.

  Nếu một cổng đã được sử dụng hoặc không kiểm tra được, launcher dừng trước khi khởi động và không kill tiến trình. Xác minh chủ sở hữu cổng thủ công trước khi thử lại. `lan.bat` (chế độ thử nghiệm) mở Web UI đầy đủ ra LAN; MCP vẫn chỉ bind 127.0.0.1 và chỉ gateway (có Bearer token cho `/mcp`) được nói chuyện với nó.

  ```

  ```json
  {
    "name": "get_local_service_health",
    "arguments": {
      "services": ["mcp", "llama", "web_ui"]
    }
  }
  ```

  ```json
  {
    "name": "get_metric_history",
    "arguments": {
      "metric": "cpu.percent",
      "from": "2026-11-12T00:00:00.000Z",
      "to": "2026-11-13T00:00:00.000Z",
      "limit": 100
    }
  }
  ```

  Ví dụ yêu cầu trong chat: “Tóm tắt snapshot hiện tại”, “Kiểm tra sức khỏe MCP và Web UI”, “Tạo báo cáo local AI”, hoặc “Tìm tên file PDF trong Downloads”. Kết quả là quan sát tại thời điểm lấy mẫu, không phải kết luận chắc chắn về nguyên nhân.

  ## Metrics, Alerts, Export

  Sampling nền tắt mặc định (`MCP_METRICS_ENABLED` không bật). Có thể bật/tắt từ MCP dashboard; khi bật, chu kỳ mặc định là 5 giây và chỉ lưu CPU/RAM/summary dung lượng đĩa. Lịch sử giới hạn 24 giờ. SQLite nằm ở `mcp-system-monitor/mcp_logs.db`, giữ WAL; migration tạo backup cạnh DB. Ghi log tool mới chỉ lưu metadata, không lưu arguments/results; DB cũ có thể còn dữ liệu lịch sử nhạy cảm.

  Cảnh báo được đánh giá khi sampling hoạt động và `MCP_ALERTS_ENABLED=true` lúc server khởi động. Rule mặc định: CPU >90% trong 30 giây, RAM >90% trong 30 giây, hoặc disk free <10%; có hysteresis/cooldown và chỉnh sửa được trong dashboard. Tắt sampling thì không có mẫu mới để đánh giá cảnh báo. Không có email, webhook hay hành động tự động.

  Dashboard hỗ trợ xem lịch sử/cảnh báo/rules và xuất báo cáo JSON hoặc Markdown theo yêu cầu. Báo cáo cũng có thể được yêu cầu bằng `run_diagnostic_report`; các API dashboard/export đều cần Bearer token khi gọi trực tiếp. Không dùng lệnh curl unauthenticated.

  ## Hành động bị vô hiệu hóa

  `open_edge`, `open_app`, `kill_process` và `get_clipboard` không có executor và bị từ chối. Đây là giới hạn phạm vi bảo mật hiện tại: thao tác mutation và clipboard bị vô hiệu hóa, không có luồng confirmation được triển khai. Không coi nội dung chat là xác nhận, và không mong các tool này hoạt động.

  ## Offline và ranh giới truy cập

  MCP dùng collector, SQLite và các endpoint loopback; không cần dịch vụ cloud để chẩn đoán. Bảo đảm offline của toàn ứng dụng còn phụ thuộc model/UI assets đã cài local. Kiểm tra health dịch vụ chỉ gọi URL cố định trong cấu hình.

  HTTP mặc định bind `127.0.0.1`; wildcard host bị từ chối. Core có kiểm tra token, Host/Origin và chặn remote khi bind loopback. LAN vẫn không được launcher/UI hỗ trợ; tài liệu này không hướng dẫn mở firewall hay bind mạng. Không chuyển tiếp cổng hoặc đưa MCP/UI ra Internet.

  Xem [trạng thái triển khai và gap](mcp-implementation.md) để biết những phần nào đã có test và những gì chưa được nghiệm thu.
## 4. Định Danh Của AI (AI Persona)


