import { useCallback, useEffect, useRef, useState } from "react";

import { type ReadingDocument, type ReadingPosition, openReadingLibrary } from "../lib/readingLibrary";

export function useReadingLibrary(enabled: boolean) {
  const [items, setItems] = useState<ReadingDocument[]>();
  const [failed, setFailed] = useState(false);
  const database = useRef<ReturnType<typeof openReadingLibrary> | undefined>(undefined);
  const revision = useRef(0);
  const store = useCallback(() => {
    database.current ??= openReadingLibrary().catch((error: unknown) => {
      database.current = undefined;
      throw error;
    });
    return database.current;
  }, []);

  const reload = useCallback(async () => {
    const current = ++revision.current;
    try {
      const result = await (await store()).list();
      if (revision.current !== current) return;
      setItems(result);
      setFailed(false);
    } catch {
      if (revision.current === current) setFailed(true);
    }
  }, [store]);

  useEffect(() => {
    if (enabled) void reload();
  }, [enabled, reload]);

  const savePosition = useCallback(async (id: string, position: ReadingPosition) => {
    await (await store()).position(id, position);
    setItems((current) =>
      current?.map((item) => item.id === id ? { ...item, position } : item),
    );
  }, [store]);

  return { items, failed, reload, store, savePosition };
}
