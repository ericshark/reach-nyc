import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Explore } from "./features/explore/Explore.tsx";
import { Methodology } from "./features/methodology/Methodology.tsx";
import { useTheme } from "./ui/theme.ts";

export function App() {
  useTheme();
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Explore />} />
        <Route path="/methodology" element={<Methodology />} />
        <Route path="*" element={<Explore />} />
      </Routes>
    </BrowserRouter>
  );
}
