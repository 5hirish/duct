import { defaultUrlTransform } from "react-markdown";
import AssetMedia from "./AssetMedia";
import { assetIdOf } from "@/lib/mediaAssets";

/** `![what it shows](duct://assets/<id>)` is a picture or clip Duct holds. A
 *  picture at any other address is a link to it: drawing it would send the
 *  reader's browser wherever the text says (lib/framePolicy.js holds an HTML
 *  brief to the same). */
export function MarkdownMedia({ src = "", alt = "" }) {
  const id = assetIdOf(src);
  if (id) return <AssetMedia id={id} alt={alt} />;
  if (/^data:image\//i.test(src)) return <img src={src} alt={alt} />; // eslint-disable-line @next/next/no-img-element
  return src ? <a href={src} target="_blank" rel="noopener noreferrer">{alt || src}</a> : null;
}

/** react-markdown drops an address it does not know, Duct's own included. */
export function mediaUrlTransform(url) {
  return assetIdOf(url) || /^data:image\//i.test(url) ? url : defaultUrlTransform(url);
}
