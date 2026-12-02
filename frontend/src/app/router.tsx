import { createBrowserRouter } from "react-router-dom";
import ReservationWorkspace from "../features/reservations/ReservationWorkspace.tsx";
import NotFound from "../shared/components/NotFound.tsx";

const router = createBrowserRouter([
  {
    path: "/",
    element: <ReservationWorkspace />,
    children: [
      { index: true },
      { path: "login" },
      { path: "book" },
      { path: "reservations" },
      { path: "tables" },
    ].map((route) => ({ ...route, element: <></> })),
  },
  { path: "*", element: <NotFound /> },
]);

export default router;
