/** TEMPORARY (Dec 2026): see reopened.ts. No server imports, so pages in the browser can use it too. */
export const REOPENED = {
  roomTypeId: "baf33b5b-7fad-46f3-832c-1848fd6a1d55",
  name: "8 in a room with fan",
  since: "2026-12-12T12:18:00.000Z",
} as const;

export const isReopened = (roomTypeId: string | null | undefined) => roomTypeId === REOPENED.roomTypeId;
