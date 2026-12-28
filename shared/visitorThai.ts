/** Thai for the pages a visitor can hit on a short link. Keyed by the default
 *  English, so copy an admin has written is always shown as they wrote it. */
const TH: Record<string, string> = {
  "Link not found": "ไม่พบลิงก์นี้",
  "There’s no link at this address. It may have been mistyped or removed.": "ไม่มีลิงก์ที่ที่อยู่นี้ อาจพิมพ์ผิดหรือถูกลบไปแล้ว",
  "Not open yet": "ยังไม่เปิด",
  "This link hasn’t opened yet. Please come back later.": "ลิงก์นี้ยังไม่ถึงเวลาเปิด ลองกลับมาใหม่ภายหลัง",
  "Link expired": "ลิงก์หมดอายุแล้ว",
  "This link has ended and no longer works.": "ลิงก์นี้สิ้นสุดแล้ว ใช้งานไม่ได้อีก",
  "Link unavailable": "ลิงก์ถูกปิดอยู่",
  "This link has been turned off by its owner.": "เจ้าของปิดลิงก์นี้ไว้",
  "Too many attempts": "ลองบ่อยเกินไป",
  "You’ve made too many requests in a short time. Please wait a moment and try again.": "มีคำขอถี่เกินไป รอสักครู่แล้วลองใหม่",
  "Something went wrong": "เกิดข้อผิดพลาด",
  "We hit an unexpected error. Please try again in a moment.": "ระบบขัดข้องชั่วคราว ลองใหม่อีกครั้งในอีกสักครู่",
  "Protected link": "ลิงก์มีรหัสผ่าน",
  "This link is password protected. Enter the password to continue.": "ใส่รหัสผ่านเพื่อเปิดลิงก์นี้",
  "Password": "รหัสผ่าน",
  "Unlock link": "เปิดลิงก์",
  "Incorrect password. Try again.": "รหัสผ่านไม่ถูกต้อง ลองใหม่อีกครั้ง",
  "Check before you continue": "ตรวจสอบก่อนไปต่อ",
  "This short link is taking you to an external website.": "ลิงก์นี้จะพาคุณไปเว็บไซต์ภายนอก",
  "You’re heading to": "กำลังจะไปที่",
  "Continue": "ไปต่อ",
  "Go to homepage": "ไปหน้าแรก",
  // The page behind "+".
  "Where this link goes": "ลิงก์นี้พาไปที่ไหน",
  "Open link": "เปิดลิงก์",
  "This link asks for a password, so its destination is hidden.": "ลิงก์นี้มีรหัสผ่าน จึงไม่แสดงปลายทาง",
  "Some visitors are sent to other pages, for example by country or device.": "ผู้เข้าชมบางคนจะถูกพาไปหน้าอื่น เช่น ตามประเทศหรืออุปกรณ์",
  "A page with several links": "หน้ารวมหลายลิงก์",
  "Clicks": "คลิก",
  "Last 30 days": "30 วันล่าสุด",
  "Countries": "ประเทศ",
  "Came from": "มาจาก",
  "Devices": "อุปกรณ์",
  "No clicks yet": "ยังไม่มีคลิก",
  "desktop": "คอมพิวเตอร์",
  "mobile": "มือถือ",
  "tablet": "แท็บเล็ต",
};

export type VisitorLang = "en" | "th";
export const visitorText = (s: string, lang: VisitorLang) => (lang === "th" ? TH[s] ?? s : s);

/** Translate every untouched default inside a copy object. */
export function localizeCopy<T>(copy: T, lang: VisitorLang): T {
  if (lang === "en") return copy;
  if (typeof copy === "string") return visitorText(copy, lang) as T;
  if (typeof copy !== "object" || copy === null) return copy;
  return Object.fromEntries(Object.entries(copy).map(([k, v]) => [k, localizeCopy(v, lang)])) as T;
}
