// A split's own git worktree (B-057, runtime/git/split-worktree.ts): its state and the shared limits. Task worktrees
// are gone – agents use git in the shell.
// Owns: these shapes. Never: behaviour (runtime/git/*), or an absolute path.

/**
 * active = the folder exists; closed = folder removed, branch kept; merged = merged into the base
 * (branch deleted); discarded = branch deleted.
 */
export type WorktreeState = 'active' | 'closed' | 'merged' | 'discarded';

/**
 * `perRepo` and `total` worktrees open whatever the disk holds; beyond them one more opens while `roomyDiskBytes` stay
 * free (runtime/git/worktree.ts roomyDisk). 22.12.2026 (2.1.119): a worktree costs disk, not memory, so the disk decides.
 */
export const WORKTREE_LIMITS = {
  perRepo: 8,
  total: 20,
  roomyDiskBytes: 10 * 1024 ** 3,
  viewNames: 50,
  storedNames: 200,
  commitMessage: 2000,
  branchSlug: 24,
} as const;

/** The mark (WorkforceError.details) of a worktree refused for lack of room: the part waits for one to close instead of failing. */
export const NO_ROOM = 'noWorktreeRoom';
