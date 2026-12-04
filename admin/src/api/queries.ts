import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, query } from "./client";
import type {
  AdminExercise,
  AdminSign,
  AdminStats,
  OutlineLesson,
  OutlineUnit,
  Role,
  SignPatch,
  UnitColor,
  UserDetail,
  UserSummary,
} from "./types";

// React Query hooks over the /api/v1/admin endpoints (docs/api.md → Admin).

export const keys = {
  stats: ["stats"] as const,
  users: (f: UserFilters) => ["users", f] as const,
  user: (id: string) => ["user", id] as const,
  signs: (f: SignFilters) => ["signs", f] as const,
  sign: (id: string) => ["sign", id] as const,
  curriculum: ["curriculum"] as const,
  exercises: (lessonId: string) => ["exercises", lessonId] as const,
};

export function useStats() {
  return useQuery({ queryKey: keys.stats, queryFn: () => api.get<AdminStats>("/admin/stats") });
}

export interface UserFilters {
  search?: string;
  role?: Role | "";
  status?: "active" | "suspended" | "";
  page: number;
}

export function useUsers(f: UserFilters) {
  return useQuery({
    queryKey: keys.users(f),
    queryFn: () => api.page<UserSummary>(`/admin/users${query({ ...f, limit: 20 })}`),
    placeholderData: keepPreviousData,
  });
}

export function useUser(id: string) {
  return useQuery({ queryKey: keys.user(id), queryFn: () => api.get<UserDetail>(`/admin/users/${id}`) });
}

/** Role change or suspend/restore. The response is the fresh detail. */
export function useUpdateUser(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { role?: Role; disabled?: boolean }) => api.patch<UserDetail>(`/admin/users/${id}`, body),
    onSuccess: (user) => {
      qc.setQueryData(keys.user(id), user);
      void qc.invalidateQueries({ queryKey: ["users"] });
      void qc.invalidateQueries({ queryKey: keys.stats });
    },
  });
}

export function useRevokeSessions(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.del<{ revoked: number }>(`/admin/users/${id}/sessions`),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.user(id) }),
  });
}

export function useDeleteUser(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.del<null>(`/admin/users/${id}`),
    onSuccess: () => {
      qc.removeQueries({ queryKey: keys.user(id) });
      void qc.invalidateQueries({ queryKey: ["users"] });
      void qc.invalidateQueries({ queryKey: keys.stats });
    },
  });
}

export interface SignFilters {
  search?: string;
  category?: string;
  verification?: string;
  page: number;
}

export function useSigns(f: SignFilters) {
  return useQuery({
    queryKey: keys.signs(f),
    queryFn: () => api.page<AdminSign>(`/admin/signs${query({ ...f, limit: 50 })}`),
    placeholderData: keepPreviousData,
  });
}

export function useSign(id: string) {
  return useQuery({ queryKey: keys.sign(id), queryFn: () => api.get<AdminSign>(`/admin/signs/${id}`) });
}

export function useUpdateSign(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SignPatch) => api.patch<AdminSign>(`/admin/signs/${id}`, body),
    onSuccess: (sign) => {
      qc.setQueryData(keys.sign(id), sign);
      void qc.invalidateQueries({ queryKey: ["signs"] });
      void qc.invalidateQueries({ queryKey: keys.stats });
    },
  });
}

export function useCurriculum() {
  return useQuery({ queryKey: keys.curriculum, queryFn: () => api.get<OutlineUnit[]>("/admin/curriculum") });
}

export type UnitPatch = Partial<{ title: string; subtitle: string | null; color: UnitColor; isPublished: boolean }>;
export type LessonPatch = Partial<{ title: string; xpReward: number; minutes: number; isPublished: boolean }>;

export function useUpdateUnit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UnitPatch }) => api.patch<OutlineUnit>(`/admin/units/${id}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.curriculum }),
  });
}

export function useUpdateLesson() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: LessonPatch }) =>
      api.patch<OutlineLesson>(`/admin/lessons/${id}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.curriculum }),
  });
}

export function useExercises(lessonId: string) {
  return useQuery({
    queryKey: keys.exercises(lessonId),
    queryFn: () => api.get<AdminExercise[]>(`/admin/lessons/${lessonId}/exercises`),
  });
}
