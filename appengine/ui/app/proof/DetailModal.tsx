import React, { useEffect, useRef, useState } from "react";
import { Modal } from "@dynatrace/strato-components/overlays";

/**
 * Card details, readiness and help open in Strato's Modal, never as a side panel.
 * The canvas still writes into its own #details node; this moves that node into the Modal while it is open
 * and gives it back when it closes, so the canvas' own handlers keep working.
 */
export function DetailModal({ root }: { root: HTMLElement | null }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const slot = useRef<HTMLDivElement | null>(null);
  const home = useRef<{ parent: HTMLElement; node: HTMLElement } | null>(null);
  useEffect(() => {
    if (!root) return;
    const sync = () => {
      const L = root.querySelector<HTMLElement>("#layout");
      const d = document.getElementById("details");
      const on = !!L && L.classList.contains("open");
      if (d) { const h = d.querySelector(".dhead h2"); setTitle(h?.textContent?.trim() || ""); }
      setOpen(on);
    };
    const mo = new MutationObserver(sync);
    mo.observe(root, { subtree: true, attributes: true, attributeFilter: ["class"], childList: true });
    // the details node keeps changing while it sits in the Modal (outside root): watch it too, for the title
    const d = document.getElementById("details"); const md = new MutationObserver(sync);
    if (d) md.observe(d, { subtree: true, childList: true, characterData: true });
    sync();
    return () => { mo.disconnect(); md.disconnect(); };
  }, [root]);
  // move the canvas' details node into the Modal body once it is mounted
  const attach = (el: HTMLDivElement | null) => {
    slot.current = el;
    const d = document.getElementById("details");
    if (el && d && d.parentElement !== el) { el.replaceChildren(); home.current = { parent: d.parentElement as HTMLElement, node: d }; el.appendChild(d); }
  };
  const giveBack = () => { const h = home.current; if (h && h.node.parentElement !== h.parent && h.parent.isConnected) h.parent.appendChild(h.node); };
  // on close, hand the node straight back to the canvas and leave a copy (no ids) for the Modal's closing animation, so it never fades out empty
  useEffect(() => { if (open) return; const h = home.current, el = slot.current;
    if (h && el && h.node.parentElement === el) { const c = h.node.cloneNode(true) as HTMLElement; c.removeAttribute("id"); c.querySelectorAll("[id]").forEach((x) => x.removeAttribute("id")); giveBack(); el.appendChild(c); }
    else giveBack(); }, [open]);
  useEffect(() => { if (open && slot.current) attach(slot.current); }, [open]);
  const dismiss = () => { (document.getElementById("dclose") as HTMLElement | null)?.click(); setOpen(false); };
  return <Modal show={open} title={title || "Details"} size="medium" onDismiss={dismiss}><div className="pc-root pc-modal" ref={attach} /></Modal>;
}
