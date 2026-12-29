# لوحة (Lawha)

تطبيق ويب للموبايل يفتح **DWG وDXF وDWF وDWFx وPDF**، ياخد مقاسات، يعدّل، ويحفظ نسخة جديدة. كل حاجة بتتم على جهازك، ومفيش ملفات بتترفع.

A mobile web app (PWA) that opens DWG, DXF, DWF, DWFx and PDF drawings, measures, edits and saves copies. Everything runs on the device.

## التثبيت على التليفون
- **Android (Chrome):** افتح الرابط ← القائمة ⋮ ← «إضافة إلى الشاشة الرئيسية» أو «تثبيت التطبيق».
- **iPhone (Safari):** افتح الرابط ← مشاركة ← «إضافة إلى الشاشة الرئيسية».

## الحدود
- DWF بيتقري ويتعدّل، والحفظ بيطلع DWG أو DXF أو PDF، مش DWF.
- DWF الأقدم من نسخة 6 والأجزاء الـ3D مش مدعومة.
- عناصر زي Solid3D وRegion مش بتظهر، لكن بتفضل محفوظة في الـDWG.
- راجع النسخة المحفوظة في الأوتوكاد قبل التسليم.

## Build
Source is in `src/`. With the files of `src/` in a `src` folder: `npm install && node build.mjs` writes `dist/`.

## License
AGPL-3.0-only (see `LICENSE`), as required by `@rodeo.build/dwf`. Also uses `@node-projects/acad-ts` (MIT), `pdf.js` (Apache-2.0), `pdf-lib` (MIT) and `earcut` (ISC).
