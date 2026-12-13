"use client";

import { useEffect, useRef } from "react";
import { io, type Socket } from "socket.io-client";

// One Socket.IO connection to realtime-service, through the gateway. The
// access cookie authenticates the handshake; the server decides which
// rooms this account receives (a vendor: its own shop only).
let socket: Socket | undefined;

const getSocket = () => {
  socket ??= io(process.env.NEXT_PUBLIC_SERVER_URI ?? "", {
    withCredentials: true,
    transports: ["websocket", "polling"],
  });
  return socket;
};

// Calls `handler` for every `event` pushed while the component is mounted.
export const useRealtime = <T,>(
  event: string,
  handler: (payload: T) => void,
  enabled = true,
) => {
  const latest = useRef(handler);
  latest.current = handler;

  useEffect(() => {
    if (!enabled) return;
    const s = getSocket();
    const listener = (payload: T) => latest.current(payload);
    s.on(event, listener);
    return () => {
      s.off(event, listener);
    };
  }, [event, enabled]);
};
