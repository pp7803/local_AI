# Sổ Tay Vận Hành Local LLM, MCP & Web UI

Tài liệu chi tiết các lệnh quản trị, khởi chạy, dừng dịch vụ cục bộ và hướng dẫn mở cổng (port) ra ngoài Internet cho máy tính của bạn.

---

## 1. Bản Đồ Cổng Dịch Vụ (Port Mapping)

| Dịch vụ | Port Cục bộ | IP LAN Nội bộ | Mô tả |
| :--- | :--- | :--- | :--- |
| **MCP Server** | `http://127.0.0.1:3011/mcp` | Không hỗ trợ LAN | HTTP authenticated; token local nằm trong `.local/mcp-token` |
| **AI Chat (llama-server)** | `http://127.0.0.1:3002` | Không hỗ trợ LAN | Inference API local |
| **Web UI (Next.js)** | `http://127.0.0.1:3111` | Không hỗ trợ LAN | Next.js bind loopback |

---

## 2. Các Lệnh Khởi Chạy Từng Dịch Vụ (Manual Start)

### 2.1. Khởi chạy MCP Server (Port mặc định 3011)
- **PowerShell / CMD:**
  ```cmd
  cd "<thư-mục-dự-án>"
  node mcp-system-monitor/server.js
  ```

### 2.2. Khởi chạy AI Chat / llama-server (Port 3002)
- **PowerShell:**
  ```powershell
  cd "<thư-mục-dự-án>"
  run.bat ai
  ```
- **Command Prompt (CMD):**
  ```cmd
  cd /d "<thư-mục-dự-án>"
  run.bat ai
  ```

### 2.3. Khởi chạy Next.js Web UI (Port 3111)
- **PowerShell / CMD:**
  ```cmd
  cd "<thư-mục-dự-án>\web-ui"
  npm.cmd run dev
  ```

---

## 3. Các Lệnh Kiểm Tra Trạng Thái & Port

### 3.1. Kiểm tra 3 cổng đang mở (3011, 3002, 3111)
- **PowerShell:**
  ```powershell
  Get-NetTCPConnection -LocalPort 3011, 3002, 3111 -State Listen -ErrorAction SilentlyContinue | Select-Object LocalAddress, LocalPort, State, OwningProcess
  ```
- **Command Prompt (CMD):**
  ```cmd
  netstat -ano | findstr /i "3011 3002 3111"
  ```

### 3.2. Kiểm tra phản hồi (Health Check & API Test)
- **Kiểm tra MCP Server:**
  ```powershell
  # Direct MCP calls require a Bearer token; use an authenticated MCP client.
  ```
- **Kiểm tra AI Server:**
  ```powershell
  # Do not use the former LAN-address health-check commands.
  ```
- **Kiểm tra Web UI:**
  ```powershell
  # Web UI is available only at 127.0.0.1:3111.
  ```

---

## 4. Các Lệnh Dừng / Tắt Dịch Vụ (Kill & Giải Phóng Port)

### 4.1. Tắt theo tên tiến trình
- **PowerShell:**
  # Ghi Chú Vận Hành Local AI và MCP

  Tất cả launcher bind loopback. Không dùng các lệnh cũ để mở cổng ra LAN/Internet; LAN hiện chưa được hỗ trợ.

  ## Cổng local

  | Dịch vụ | URL | Ghi chú |
  |---|---|---|
  | MCP | `http://127.0.0.1:3011/mcp` | HTTP có Bearer token; token tự tạo trong `.local/mcp-token`. |
  | llama-server | `http://127.0.0.1:3002` | Inference API local. |
  | Web UI | `http://127.0.0.1:3111` | Next.js bind loopback. |

  ## Khởi chạy

  - `run.bat` hoặc `run.bat all`: preflight cổng, chuẩn bị token MCP, sau đó chạy MCP `--http`, llama-server và build/chạy Web UI.
  - `run.bat mcp`: chỉ chạy MCP HTTP authenticated. Transport server mặc định là stdio khi chạy `node mcp-system-monitor/server.js` không có cờ.
  - `run.bat ai`: chỉ chạy llama-server.
  - `run.bat ui`: build rồi chạy Web UI.
  - MCP stdio client dùng [mcp-servers.json](../mcp-servers.json). Config dùng `mcpServers`, `node`, đường dẫn tương đối `mcp-system-monitor/server.js` và `cwd` workspace; không gắn đường dẫn user cụ thể.

  Biến tùy chọn: `LLAMA_MODEL_PATH`, `LLAMA_CONTEXT_SIZE`, `LLAMA_THREADS`; cho MCP có `MCP_PORT`, `MCP_HOST`, `MCP_METRICS_ENABLED`, `MCP_ALERTS_ENABLED`, `MCP_SAMPLING_INTERVAL_MS` và `MCP_DB_PATH`. Đừng đặt token trong file config được commit. Token mặc định nằm trong `.local/mcp-token`; không chia sẻ file đó.

  ## Port Conflict và Dừng

  Launcher kiểm tra cổng MCP mặc định `3011` (hoặc `MCP_PORT`), `3002` và `3111` trước khi start. Nếu cổng đang lắng nghe hoặc không thể xác minh, lệnh nêu dịch vụ dự kiến trên cổng đó rồi dừng; listener có thể thuộc ứng dụng khác. Launcher không kill process, không giải phóng port và không thay đổi firewall. Hãy tự xác minh PID/ứng dụng sở hữu cổng rồi chỉ đóng đúng tiến trình do bạn quản lý.

  `run.bat stop` chỉ in hướng dẫn. Dừng bằng Ctrl+C trong đúng cửa sổ dịch vụ hoặc đóng đúng cửa sổ do launcher mở. Không dùng `taskkill` theo tên tiến trình chung hoặc script tự động kill PID theo port.

  ## MCP Dashboard và Dữ liệu

  Dashboard tích hợp có thể xem trạng thái sampling, metrics, lịch sử, rules, cảnh báo, log metadata và xuất report JSON/Markdown. Sampling tắt mặc định; bật rõ trong dashboard. Cảnh báo cần `MCP_ALERTS_ENABLED=true` khi khởi động server.

  Database mặc định ở `mcp-system-monitor/mcp_logs.db`; WAL/SHM và backup migration ở cùng thư mục. Log mới không lưu tool arguments/results; bản DB cũ có thể chứa dữ liệu nhạy cảm. Giữ `.local/`, database, backup, `node_modules`, `.next` và dữ liệu eval riêng tư ngoài git theo root `.gitignore`.

  Không có lệnh trực tiếp không xác thực trong ghi chú này. Chi tiết tool và schema nằm ở [docs/mcp.md](mcp.md); giới hạn nghiệm thu nằm ở [docs/mcp-implementation.md](mcp-implementation.md).
Để bạn bè hoặc điện thoại ở ngoài đường (không cùng mạng WiFi) có thể truy cập Web UI và AI Chat:
