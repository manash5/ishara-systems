// Shared state + module mocks for route tests. Used from jest.mock factories in the test files.

type SignedUrlItem = { path: string; signedUrl: string; error: null };

export const state: {
  db: unknown;
  buckets: string[];
  createSignedUrls: jest.Mock<Promise<{ data: SignedUrlItem[]; error: null }>, [string[], number]>;
} = {
  db: null,
  buckets: [],
  createSignedUrls: jest.fn(),
};

export function resetSigning() {
  state.buckets = [];
  state.createSignedUrls.mockReset();
  state.createSignedUrls.mockImplementation(async (paths) => ({
    data: paths.map((path) => ({ path, signedUrl: `https://signed.test/${path}?token=t`, error: null })),
    error: null,
  }));
}

export const dbModule = {
  getDb: () => state.db,
  pingDb: async () => {},
  closeDb: async () => {},
};

export const supabaseModule = {
  getSupabaseAdmin: () => ({
    storage: {
      from: (bucket: string) => {
        state.buckets.push(bucket);
        return { createSignedUrls: state.createSignedUrls };
      },
    },
  }),
};
