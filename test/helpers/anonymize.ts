import { removePersonData } from '@/server/retention';
import type { Ctx } from '@/server/ctx';
import type { Staff } from '@/server/common';

/** Removes a person's data the way a program manager would, for tests that check what is left behind. */
export const anonymizeForTest = (ctx: Ctx, manager: Staff, personId: number) => removePersonData(ctx, manager, personId);
