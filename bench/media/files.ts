// Small real files, written by hand, so no font, encoder or download is needed.

function pdf(objects: Array<string | Buffer>): Buffer {
  const parts = [Buffer.from("%PDF-1.4\n")];
  const at = objects.map((o, i) => {
    const start = Buffer.concat(parts).length;
    parts.push(Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(o as string), Buffer.from("\nendobj\n"));
    return start;
  });
  const start = Buffer.concat(parts).length;
  const places = at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("");
  parts.push(Buffer.from(`xref\n0 ${at.length + 1}\n0000000000 65535 f \n${places}trailer\n<< /Size ${at.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`));
  return Buffer.concat(parts);
}
const pdfPage = (resources: string, content: string, ...more: Array<string | Buffer>) =>
  pdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 640 360] /Contents 4 0 R /Resources << ${resources} >> >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    ...more,
  ]);

/** A PDF whose text can be copied. */
export const typedPdf = (...lines: string[]) =>
  pdfPage("/Font << /F 5 0 R >>", `BT /F 22 Tf 40 310 Td 44 TL ${lines.map((l) => `(${l}) Tj T*`).join(" ")} ET`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");

/** A PDF that is only a photograph of a page. */
export const scannedPdf = (jpeg: Buffer, width: number, height: number) =>
  pdfPage(
    "/XObject << /I 5 0 R >>",
    "640 0 0 360 0 0 cm /I Do",
    Buffer.concat([
      Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`),
      jpeg,
      Buffer.from("\nendstream"),
    ]),
  );
