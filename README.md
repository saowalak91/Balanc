# ฿ Balanc — ระบบรายรับ-รายจ่าย

เว็บแอปบันทึกเงินเข้า-เงินออก พร้อมรายงานสรุป พร้อม deploy บน [Render](https://render.com)

## ความสามารถ

- **ผู้ใช้หลายคน**: สมัครสมาชิกและเข้าสู่ระบบได้ ข้อมูลของแต่ละคนแยกจากกัน และเปลี่ยนรหัสผ่านได้
- **บันทึกรายการ**: รายรับและรายจ่าย ระบุจำนวนเงิน วันที่ หมวดหมู่ ช่องทาง (เงินสด/โอน/บัตร) และรายละเอียด
- **หมวดหมู่**: มีหมวดเริ่มต้นให้ เพิ่ม แก้ไข ลบ และกำหนดสีเองได้
- **ภาพรวม (Dashboard)**: ยอดรายเดือน ยอดคงเหลือสะสม กราฟ 12 เดือน และสัดส่วนรายจ่าย
- **ค้นหาและกรองรายการ**: ตามช่วงวันที่ ประเภท หมวดหมู่ ช่องทาง หรือคำค้น
- **รายงานสรุป**:
  - ยอดยกมา, รายรับ, รายจ่าย, สุทธิ, ยอดยกไป, อัตราการออม และค่าเฉลี่ยรายจ่ายต่อวัน
  - สรุปตามหมวดหมู่ (พร้อม %), ตามช่องทาง, รายเดือน และรายวัน
  - รายจ่ายสูงสุด 10 อันดับ
  - ส่งออกไฟล์ CSV (เปิดใน Excel แล้วภาษาไทยไม่เพี้ยน) และสั่งพิมพ์ได้
- **นำเข้าข้อมูล**: จากไฟล์สำรองของ Moneypod (.xlsx) และไฟล์ CSV ที่ส่งออกจาก Balanc (ใช้กู้คืนข้อมูล) มีตัวอย่างให้ตรวจก่อน สร้างหมวดหมู่ให้อัตโนมัติ และนำเข้าไฟล์เดิมซ้ำได้โดยไม่เกิดรายการซ้ำ

## เทคโนโลยี

Node.js 22+, Express, PostgreSQL และหน้าเว็บ HTML/JS ล้วนที่ใช้ Chart.js

ถ้าไม่ได้ตั้ง `DATABASE_URL` ระบบจะใช้ SQLite ในเครื่องแทน (`data/balanc.db`) เหมาะกับการทดสอบ

## รันในเครื่อง

```bash
npm install
npm start        # เปิด http://localhost:3000
```

## Deploy บน Render

### วิธีที่ 1: Blueprint (แนะนำ)

Render แบบฟรีให้มีฐานข้อมูลฟรีได้แค่ 1 ตัวต่อบัญชี `render.yaml` จึง**ไม่สร้างฐานข้อมูลใหม่** แต่จะให้ใส่ `DATABASE_URL` ของฐานข้อมูลที่มีอยู่แล้วเอง

1. เตรียม PostgreSQL ไว้ 1 ตัว เลือกได้ดังนี้
   - **ใช้ฐานข้อมูล Render ที่มีอยู่แล้ว**: เปิดฐานข้อมูลนั้นแล้วคัดลอก *Internal Database URL* ตาราง Balanc จะแยกอยู่ใน schema `balanc` จึงไม่ปนกับตารางของแอปอื่น
   - **ใช้ Postgres ฟรีจากที่อื่น** เช่น [Neon](https://neon.tech) หรือ [Supabase](https://supabase.com) แล้วคัดลอก connection string
2. ใน Render ไปที่ **New → Blueprint** แล้วเลือก repo นี้
3. เมื่อ Render ถามค่า `DATABASE_URL` ให้วาง URL จากข้อ 1 (`SESSION_SECRET` ระบบสุ่มให้เอง)
4. รอ deploy เสร็จ แล้วเปิด URL ของ service จากนั้นสมัครสมาชิกเพื่อเริ่มใช้งาน

### วิธีที่ 2: สร้างเอง

1. **New → PostgreSQL** แล้วคัดลอก *Internal Database URL*
2. **New → Web Service** แล้วเลือก repo
   - Build Command: `npm ci`
   - Start Command: `npm start`
   - Health Check Path: `/api/health`
3. ตั้ง Environment Variables ตามตารางด้านล่าง

| ตัวแปร | ค่า |
|---|---|
| `DATABASE_URL` | Internal Database URL ของ Postgres |
| `SESSION_SECRET` | ข้อความสุ่มยาว ๆ |
| `NODE_ENV` | `production` |
| `NODE_VERSION` | `22` |
| `ALLOW_REGISTER` | `true` หรือ `false` (ปิดรับสมัครหลังสร้างบัญชีแล้ว) |
| `DB_SCHEMA` | `balanc` (schema ที่เก็บตาราง ใช้เมื่อแชร์ฐานข้อมูลกับแอปอื่น ค่าเริ่มต้นคือ `public`) |

> **หมายเหตุ**
> - Web Service แบบ Free จะหลับเมื่อไม่มีคนใช้ ครั้งแรกที่เปิดอาจรอประมาณ 30–60 วินาที
> - Postgres แบบ Free มีอายุจำกัด ควรอัปเกรดหรือสำรองข้อมูล (ส่งออก CSV) ถ้าใช้งานจริง
> - ห้ามใช้ SQLite บน Render เพราะไฟล์จะหายทุกครั้งที่ deploy ใหม่ ต้องตั้ง `DATABASE_URL` เสมอ

## API ย่อ

| Method | Path | คำอธิบาย |
|---|---|---|
| POST | `/api/auth/register`, `/api/auth/login`, `/api/auth/logout` | ยืนยันตัวตน |
| GET | `/api/auth/me` | ผู้ใช้ปัจจุบัน |
| GET/POST/PUT/DELETE | `/api/categories[/:id]` | หมวดหมู่ |
| GET/POST/PUT/DELETE | `/api/transactions[/:id]` | รายการ (query: `from`, `to`, `type`, `category_id`, `method`, `q`, `page`) |
| GET | `/api/reports/summary` | รายงานสรุป |
| GET | `/api/reports/export.csv` | ส่งออก CSV |
| GET | `/api/health` | health check |
