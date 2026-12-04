import { Route, Routes } from "react-router";
import { RequireAdmin } from "./auth/RequireAdmin";
import { Layout } from "./components/Layout";
import { CurriculumPage } from "./pages/CurriculumPage";
import { DashboardPage } from "./pages/DashboardPage";
import { LessonExercisesPage } from "./pages/LessonExercisesPage";
import { LoginPage } from "./pages/LoginPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { SignEditPage } from "./pages/SignEditPage";
import { SignsPage } from "./pages/SignsPage";
import { UserDetailPage } from "./pages/UserDetailPage";
import { UsersPage } from "./pages/UsersPage";

/** Every page except /login needs a signed-in admin. */
export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          <RequireAdmin>
            <Layout />
          </RequireAdmin>
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="users" element={<UsersPage />} />
        <Route path="users/:id" element={<UserDetailPage />} />
        <Route path="signs" element={<SignsPage />} />
        <Route path="signs/:id" element={<SignEditPage />} />
        <Route path="curriculum" element={<CurriculumPage />} />
        <Route path="lessons/:id/exercises" element={<LessonExercisesPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
