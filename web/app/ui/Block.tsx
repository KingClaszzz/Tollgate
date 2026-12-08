"use client";

import { useEffect, useState } from "react";
import { publicClient } from "@tollgate/core";

/** The current Aevum block, polled from the public RPC. */
export default function Block() {
  const [block, setBlock] = useState<bigint>();
  useEffect(() => {
    const tick = () => publicClient.getBlockNumber({ cacheTime: 0 }).then(setBlock, () => {});
    tick();
    const id = setInterval(tick, 2000);
    return () => clearInterval(id);
  }, []);
  return <>{block === undefined ? "…" : block.toLocaleString("en-US")}</>;
}
