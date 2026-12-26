import type { ForgeItem } from "./forge";

export interface Vec {
  x: number;
  y: number;
}

/** The structural subset of an OBR scene item the battle log reads. */
export interface SceneItem extends ForgeItem {
  type: string;
  layer: string;
  zIndex: number;
  position: Vec;
  rotation: number;
  scale: Vec;
  image?: { width: number; height: number; url: string };
  grid?: { dpi: number; offset: Vec };
}

/** Everything needed to turn scene coordinates into map-image pixels. */
export interface MapFrame {
  position: Vec;
  rotation: number;
  scale: Vec;
  gridDpi: number;
  offset: Vec;
  width: number;
  height: number;
  sceneDpi: number;
}

export interface GridInfo {
  type: string;
  scale: string;
  dpi: number;
}

export interface MapInfo {
  name: string;
  url: string;
  /** Image pixels. */
  width: number;
  height: number;
  /** OBR scene units. */
  sceneWidth: number;
  sceneHeight: number;
  /** One grid square, in image pixels. */
  cell: Vec;
  gridOffset: Vec;
}

export type EndReason = "initiative-cleared" | "superseded";

export type BattleEntry = { t: string } & (
  | { type: "battle-start"; battle: string; map: MapInfo | null; grid: GridInfo }
  | {
      type: "token";
      ref: string;
      itemId: string;
      name: string;
      at: Vec;
      hp: number | null;
      init: number | null;
      cells: Vec | null;
      image: string | null;
    }
  | { type: "move"; ref: string; from: Vec; to: Vec }
  | { type: "hp"; ref: string; from: number | null; to: number }
  | { type: "init"; ref: string; from: number | null; to: number }
  | { type: "gone"; ref: string }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "battle-end"; battle: string; reason: EndReason }
);

/** Stored beside the entries: what a refresh cannot recover from them. */
export interface BattleRecord {
  id: string;
  open: boolean;
  mapItemId: string | null;
  frame: MapFrame | null;
}
