/** Lower-cases, strips Vietnamese accents (đ -> d) and collapses whitespace, so keyword checks ignore diacritics. */
export function normalizeVietnamese(value: string): string {
  return value
    .replace(/[đĐ]/g, (letter) => letter === "Đ" ? "D" : "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}
