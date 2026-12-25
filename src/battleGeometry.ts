import type { MapFrame, MapInfo, SceneItem, Vec } from "./battleTypes";
import { F_ON_LIST } from "./constants";

/** Two decimals, and never -0. */
function round(n: number): number {
  return Math.round(n * 100) / 100 + 0;
}

/** Scene units per image pixel at scale 1. */
function unitsPerPixel(f: MapFrame): number {
  return f.sceneDpi / f.gridDpi;
}

/** null when the item is not a usable map image. */
export function frameOf(map: SceneItem, sceneDpi: number): MapFrame | null {
  if (!map.image || !map.grid) return null;
  return {
    position: { x: map.position.x, y: map.position.y },
    rotation: map.rotation,
    scale: { x: map.scale.x, y: map.scale.y },
    gridDpi: map.grid.dpi,
    offset: { x: map.grid.offset.x, y: map.grid.offset.y },
    width: map.image.width,
    height: map.image.height,
    sceneDpi,
  };
}

/**
 * Scene coordinates to pixels on the original map image. OBR draws an image
 * so that its grid offset lands on the item's `position`, scaled so one image
 * grid cell covers one scene grid cell, then applies scale and rotation about
 * that point; this undoes each in turn. With no map, scene coordinates.
 */
export function toMapPoint(p: Vec, frame: MapFrame | null): Vec {
  if (!frame) return { x: round(p.x), y: round(p.y) };
  const k = unitsPerPixel(frame);
  // OBR rotation is clockwise in degrees, with y pointing down.
  const a = (-frame.rotation * Math.PI) / 180;
  const dx = p.x - frame.position.x;
  const dy = p.y - frame.position.y;
  const lx = dx * Math.cos(a) - dy * Math.sin(a);
  const ly = dx * Math.sin(a) + dy * Math.cos(a);
  return {
    x: round(frame.offset.x + lx / (frame.scale.x * k)),
    y: round(frame.offset.y + ly / (frame.scale.y * k)),
  };
}

export function isOnMap(p: Vec, frame: MapFrame): boolean {
  const { x, y } = toMapPoint(p, frame);
  return x >= 0 && y >= 0 && x <= frame.width && y <= frame.height;
}

/**
 * The map under the most initiative-list tokens. Overlapping maps: the top
 * one gets the token. Ties: more CHARACTER tokens, then higher zIndex.
 */
export function pickBattleMap(items: SceneItem[], sceneDpi: number): SceneItem | null {
  const maps = items
    .filter((i) => i.layer === "MAP" && i.type === "IMAGE")
    .map((item) => ({ item, frame: frameOf(item, sceneDpi), listed: 0, characters: 0 }))
    .sort((a, b) => b.item.zIndex - a.item.zIndex);

  for (const item of items) {
    const listed = item.metadata[F_ON_LIST] === true;
    const character = item.layer === "CHARACTER";
    if (!listed && !character) continue;
    const under = maps.find((m) => m.frame && isOnMap(item.position, m.frame));
    if (!under) continue;
    if (listed) under.listed++;
    if (character) under.characters++;
  }

  // sort() is stable, so equal counts keep the zIndex order from above.
  const best = maps.sort((a, b) => b.listed - a.listed || b.characters - a.characters)[0];
  return best && best.listed > 0 ? best.item : null;
}

export function describeMap(map: SceneItem, frame: MapFrame): MapInfo {
  const k = unitsPerPixel(frame);
  const sx = Math.abs(frame.scale.x);
  const sy = Math.abs(frame.scale.y);
  return {
    name: map.name,
    url: map.image?.url ?? "",
    width: frame.width,
    height: frame.height,
    sceneWidth: round(frame.width * sx * k),
    sceneHeight: round(frame.height * sy * k),
    cell: { x: round(frame.gridDpi / sx), y: round(frame.gridDpi / sy) },
    gridOffset: { x: round(frame.offset.x), y: round(frame.offset.y) },
  };
}

/** A token's size in grid squares, or null when it is not an image. */
export function tokenCells(item: SceneItem): Vec | null {
  if (!item.image || !item.grid) return null;
  return {
    x: round((item.image.width / item.grid.dpi) * Math.abs(item.scale.x)),
    y: round((item.image.height / item.grid.dpi) * Math.abs(item.scale.y)),
  };
}
