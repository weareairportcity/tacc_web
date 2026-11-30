/** iPhones the installed app has a launch image for: screen size in points and pixel ratio (portrait). */
export const LAUNCH_DEVICES = [
  { width: 440, height: 956, ratio: 3 }, // 16 Pro Max
  { width: 402, height: 874, ratio: 3 }, // 16 Pro
  { width: 430, height: 932, ratio: 3 }, // 15/14 Pro Max, 15 Plus
  { width: 393, height: 852, ratio: 3 }, // 15, 15 Pro, 14 Pro, 16
  { width: 428, height: 926, ratio: 3 }, // 14 Plus, 13/12 Pro Max
  { width: 390, height: 844, ratio: 3 }, // 14, 13, 12
  { width: 375, height: 812, ratio: 3 }, // X, XS, 11 Pro, 13 mini
  { width: 414, height: 896, ratio: 3 }, // XS Max, 11 Pro Max
  { width: 414, height: 896, ratio: 2 }, // XR, 11
  { width: 414, height: 736, ratio: 3 }, // 6/7/8 Plus
  { width: 375, height: 667, ratio: 2 }, // 6/7/8, SE 2 and 3
  { width: 320, height: 568, ratio: 2 }, // SE 1
] as const;

/** The <link rel="apple-touch-startup-image"> entries for Next's metadata. */
export const launchImages = LAUNCH_DEVICES.map((d) => ({
  url: `/commune/launch/${d.width * d.ratio}x${d.height * d.ratio}.png`,
  media: `(device-width: ${d.width}px) and (device-height: ${d.height}px) and (-webkit-device-pixel-ratio: ${d.ratio}) and (orientation: portrait)`,
}));
