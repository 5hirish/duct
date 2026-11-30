import { createContext } from "react";

/**
 * The line under a tile's name: what kind of source it is (its category,
 * translated). Set by the Toolbox's browser around each tile it draws, so the
 * twenty-odd cards that render a `ConnectorTile` need not each be told. Its
 * own module, because the browser and the tile would otherwise import each
 * other.
 */
export const TileKind = createContext("");
