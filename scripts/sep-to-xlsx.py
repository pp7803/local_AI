"""Chuẩn hóa sep.txt (sGetData###[json]) và xuất sang sep.xlsx.

Sheet "Danh sách": dữ liệu đã làm sạch, dòng có vấn đề được tô màu + ghi chú.
Sheet "Dữ liệu gốc": dữ liệu nguyên bản để đối chiếu.
Sheet "Tổng hợp": thống kê các lỗi đã xử lý.
"""
import json
import re
import sys
import unicodedata
from collections import Counter
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

root = Path(__file__).resolve().parent.parent
src = Path(sys.argv[1]) if len(sys.argv) > 1 else root / "sep.txt"
dst = Path(sys.argv[2]) if len(sys.argv) > 2 else src.with_suffix(".xlsx")

text = src.read_text(encoding="utf-8-sig").strip()
raw_rows = json.loads(text.split("###", 1)[1] if "###" in text else text)

SUFFIX_RE = re.compile(r"\s*[-–]\s*(HPDQ|HMN|VPTD)\s*$", re.I)
TEST_NAME_RE = re.compile(
    r"\b(admin|eoffice|test)\b|^(Giám đốc|Nhân viên|Trưởng phòng|Chủ tịch|Tổng giám đốc|"
    r"Phó Tổng giám đốc|Tổ (?:phó|trưởng) Tổ An ninh|Văn thư lưu trữ)\s*\d+(\s+\w+)?$|"
    r"^(Ke toan|Thu mua)\s*\d+",
    re.I,
)


def clean(s):
    """NFC, đổi NBSP/ký tự lạ thành khoảng trắng, gộp và cắt khoảng trắng."""
    if s is None:
        return ""
    s = unicodedata.normalize("NFC", str(s)).replace("\xa0", " ").replace("\u200b", "")
    return re.sub(r"\s+", " ", s).strip()


def norm_phone(p):
    """Trả về (số_chuẩn, ghi_chú). Số VN hợp lệ: 0 + 9 chữ số."""
    p = clean(p)
    if not p:
        return "", None
    digits = re.sub(r"[\s.\-()]", "", p)
    if digits.startswith("+84"):
        digits = "0" + digits[3:]
    elif digits.startswith("84") and len(digits) == 11:
        digits = "0" + digits[2:]
    if re.fullmatch(r"0\d{9}", digits):
        return digits, None
    if re.fullmatch(r"[1-9]\d{8}", digits):  # thiếu số 0 đầu
        return "0" + digits, "SĐT thiếu số 0 đầu (đã bổ sung)"
    return "", f"SĐT không hợp lệ, đã bỏ: {p}"


records, stats = [], Counter()
for r in raw_rows:
    notes = []
    name_raw = r.get("FullName") or ""
    name = clean(name_raw)
    unit = ""
    m = SUFFIX_RE.search(name)
    if m:
        unit = m.group(1).upper()
        name = clean(name[: m.start()])
        stats["Tách hậu tố đơn vị khỏi họ tên"] += 1
    elif name != name_raw:
        stats["Làm sạch khoảng trắng họ tên"] += 1

    pos_raw = r.get("Position") or ""
    pos = clean(pos_raw)
    if pos and pos != pos_raw:
        stats["Làm sạch khoảng trắng chức vụ"] += 1
    if not pos:
        notes.append("Thiếu chức vụ")
        stats["Thiếu chức vụ"] += 1

    email_raw = r.get("Email") or ""
    email = clean(email_raw).lower()
    if email != email_raw:
        stats["Email chuyển chữ thường"] += 1
    login = clean(r.get("LoginName")).lower() or email

    phone, pnote = norm_phone(r.get("Mobile"))
    if pnote:
        notes.append(pnote)
        stats["SĐT bổ sung số 0" if "bổ sung" in pnote else "SĐT không hợp lệ (đã bỏ)"] += 1

    if name and name.isascii() and not unit:
        notes.append("Họ tên không dấu")
        stats["Họ tên không dấu"] += 1

    if TEST_NAME_RE.search(name):
        notes.append("Nghi tài khoản test/hệ thống")
        stats["Nghi tài khoản test/hệ thống"] += 1

    records.append(
        {
            "ID": r.get("ID", ""),
            "FullName": name,
            "Unit": unit,
            "Position": pos,
            "Email": email,
            "Mobile": phone,
            "LoginName": login,
            "Notes": notes,
        }
    )

# SĐT trùng giữa nhiều người
phone_count = Counter(x["Mobile"] for x in records if x["Mobile"])
for x in records:
    if x["Mobile"] and phone_count[x["Mobile"]] > 1:
        x["Notes"].append("SĐT trùng với người khác")
        stats["SĐT trùng"] += 1
# Họ tên trùng (khác email) chỉ để thông tin
name_count = Counter((x["FullName"], x["Unit"]) for x in records)
for x in records:
    if name_count[(x["FullName"], x["Unit"])] > 1 and not any("test" in n for n in x["Notes"]):
        x["Notes"].append("Trùng họ tên (khác email)")
        stats["Trùng họ tên (khác email)"] += 1

# ---------------- Xuất Excel ----------------
HEAD_FILL = PatternFill("solid", fgColor="1F4E78")
WARN_FILL = PatternFill("solid", fgColor="FFF2CC")
ERR_FILL = PatternFill("solid", fgColor="F8CBAD")
BAD_NOTES = ("không hợp lệ", "Thiếu chức vụ", "test")


def style_header(ws):
    for cell in ws[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = HEAD_FILL
        cell.alignment = Alignment(horizontal="center", vertical="center")
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = ws.dimensions


def autosize(ws, text_cols=()):
    for ci in range(1, ws.max_column + 1):
        letter = get_column_letter(ci)
        if ci in text_cols:
            for cell in ws[letter][1:]:
                cell.number_format = "@"
        width = max(len(str(c.value or "")) for c in ws[letter])
        ws.column_dimensions[letter].width = min(max(width + 2, 8), 55)


wb = Workbook()
ws = wb.active
ws.title = "Danh sách"
ws.append(["STT", "ID", "Họ và tên", "Đơn vị", "Chức vụ", "Email", "Số điện thoại", "Tài khoản đăng nhập", "Ghi chú"])
for i, x in enumerate(records, 1):
    ws.append([i, x["ID"], x["FullName"], x["Unit"], x["Position"], x["Email"], x["Mobile"], x["LoginName"], "; ".join(x["Notes"])])
    if x["Notes"]:
        fill = ERR_FILL if any(b in n for n in x["Notes"] for b in BAD_NOTES) else WARN_FILL
        for cell in ws[ws.max_row]:
            cell.fill = fill
style_header(ws)
autosize(ws, text_cols=(7,))

ws2 = wb.create_sheet("Dữ liệu gốc")
orig_cols = ["STT", "ID", "FullName", "Position", "Email", "Mobile", "AccountID", "LoginName"]
ws2.append(orig_cols)
for r in raw_rows:
    ws2.append([r.get(c) if r.get(c) is not None else "" for c in orig_cols])
style_header(ws2)
autosize(ws2, text_cols=(6,))

ws3 = wb.create_sheet("Tổng hợp")
ws3.append(["Nội dung xử lý", "Số dòng"])
ws3.append(["Tổng số dòng", len(records)])
for k, v in sorted(stats.items(), key=lambda kv: -kv[1]):
    ws3.append([k, v])
ws3.append(["Dòng có ghi chú", sum(1 for x in records if x["Notes"])])
ws3.append(["Cột AccountID (rỗng 100%) đã loại khỏi sheet Danh sách", ""])
ws3.append(["Chú thích màu", "Vàng: cần xem lại; Cam: lỗi (SĐT sai / thiếu chức vụ / nghi tài khoản test)"])
style_header(ws3)
autosize(ws3)

wb.save(dst)
print(f"{len(records)} dòng -> {dst}")
for k, v in sorted(stats.items(), key=lambda kv: -kv[1]):
    print(f"  {k}: {v}")
