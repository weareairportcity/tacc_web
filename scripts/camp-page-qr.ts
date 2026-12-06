import QRCode from "qrcode";
import { writeFileSync } from "node:fs";

async function main() {
  const url = "https://commune.theairportcitychurch.com/camps/until-the-spirit-be-poured";
  const png = "until-the-spirit-be-poured-qr.png";
  const svg = "until-the-spirit-be-poured-qr.svg";
  await QRCode.toFile(png, url, {
    type: "png",
    width: 1200,
    margin: 2,
    errorCorrectionLevel: "M",
    color: { dark: "#0c0a09", light: "#ffffff" },
  });
  writeFileSync(
    svg,
    await QRCode.toString(url, {
      type: "svg",
      margin: 2,
      errorCorrectionLevel: "M",
      color: { dark: "#0c0a09", light: "#ffffff" },
    }),
  );
  console.log(url);
  console.log(png);
  console.log(svg);
}

main();
