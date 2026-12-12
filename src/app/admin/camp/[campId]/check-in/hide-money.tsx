"use client";

import { createContext, useContext } from "react";

/** The food team sees that someone isn't fully paid, never how much. */
export const HideMoney = createContext(false);
export const useHideMoney = () => useContext(HideMoney);
