'use server';

// Server actions are public endpoints, so every one signs the caller in through requireStaff() first.
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { COOKIE_SECURITY } from '@/lib/supabase/env';
import { VIEW_COOKIE } from '@/server/authz';
import type { Ctx } from '@/server/ctx';
import { noDemo } from '@/server/common';
import { ctxFor } from '@/server/runtime';
import { requireStaff } from '@/server/session';
import { reachOut } from '@/server/at-risk';
import { closeCase, reopenCase } from '@/server/close-case';
import { addBulletinItem, removeBulletinItem } from '@/server/bulletin';
import { removeProvider, saveProvider, updateProvider } from '@/server/providers';
import { setBarrier } from '@/server/barriers';
import { addNote, deleteNote } from '@/server/notes';
import { addReferral, setOpenings, setReferralStatus } from '@/server/referrals';
import { releaseNow } from '@/server/release';
import { arrangeForVisit, setRideStatus } from '@/server/rides';
import { quickAction } from '@/server/quick-actions';
import { setEmailAlerts } from '@/server/staff-email';
import { recordDeletionRequest, removePersonData } from '@/server/retention';
import * as staffOps from '@/server/staff';
import { approveBuiltIn, approveTemplate, isKey, saveDraft } from '@/server/templates';
import { UserError, type AppointmentInput, type PersonChange, type Staff } from '@/server/staff';

const str = (f: FormData, k: string) => String(f.get(k) ?? '');
const on = (f: FormData, k: string) => f.get(k) === 'on';
function id(f: FormData, k: string): number {
  const n = Number(f.get(k));
  if (!Number.isInteger(n) || n <= 0) throw new Error('Bad id');
  return n;
}

/** Runs a staff operation, then returns to `back` with a success or problem message. */
async function act(back: string, done: string, op: (ctx: Ctx, staff: Staff) => Promise<unknown>) {
  const staff = await requireStaff();
  let problem: string | null = null;
  try {
    // An operation may return its own sentence about what happened.
    const said = await op(ctxFor(staff), staff);
    if (typeof said === 'string') done = said;
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    problem = e.message;
  }
  const [path, query] = back.split('?');
  revalidatePath(path);
  redirect(`${path}?${query ? `${query}&` : ''}${problem ? 'error' : 'ok'}=${encodeURIComponent(problem ?? done)}`);
}

const PERSON_TABS = ['visits', 'barriers', 'notes', 'texts', 'privacy', 'settings'];
/** The person's page, on the tab the form was sent from. Only known tab names reach the address. */
function personPage(f: FormData, personId: number): string {
  const tab = str(f, 'tab');
  return `/people/${personId}${PERSON_TABS.includes(tab) ? `?tab=${tab}` : ''}`;
}

/** The message library, still showing the message that was being worked on. */
const templatePage = (key: string) => (isKey(key) ? `/templates?m=${key}` : '/templates');

const visitInput = (f: FormData): AppointmentInput => ({
  when: str(f, 'when'),
  provider: str(f, 'provider'),
  type: str(f, 'type'),
  place: str(f, 'place'),
  providerPhone: str(f, 'providerPhone'),
  confirmed: on(f, 'confirmed'),
  kind: str(f, 'kind') === 'contact' ? 'contact' : 'treatment',
  rideNeeded: on(f, 'rideNeeded'),
});

/** Switches a manager between the staff and admin views. It cannot raise anyone's permissions (see inView). */
export async function setView(f: FormData) {
  await requireStaff();
  const jar = await cookies();
  if (str(f, 'view') === 'staff') jar.set(VIEW_COOKIE, 'staff', { ...COOKIE_SECURITY, path: '/' });
  else jar.delete(VIEW_COOKIE);
  revalidatePath('/', 'layout');
  redirect('/caseload'); // the page they were on may be for managers only
}

export async function claimAlert(f: FormData) {
  const alertId = id(f, 'alertId');
  await act(`/alerts/${alertId}`, 'You own this alert.', async (ctx, staff) => {
    if (!(await staffOps.claimAlert(ctx, staff, alertId))) throw new UserError('Someone else already claimed it.');
  });
}

export async function closeAlert(f: FormData) {
  const alertId = id(f, 'alertId');
  await act(`/alerts/${alertId}`, 'Alert closed.', (ctx, staff) =>
    staffOps.closeAlert(ctx, staff, alertId, { action: str(f, 'action'), failureReason: str(f, 'failureReason') }));
}

export async function runQuickAction(f: FormData) {
  const alertId = id(f, 'alertId');
  await act(`/alerts/${alertId}`, 'Done.', (ctx, staff) =>
    quickAction(ctx, staff, alertId, str(f, 'quick'), { pickupPlace: str(f, 'pickupPlace'), pickupAt: str(f, 'pickupAt'), note: str(f, 'rideNote') }));
}

export async function changeDue(f: FormData) {
  const alertId = id(f, 'alertId');
  await act(`/alerts/${alertId}`, 'Follow-up time saved.', (ctx, staff) => staffOps.setAlertDue(ctx, staff, alertId, str(f, 'when')));
}

export async function markAlertDone(f: FormData) {
  const alertId = id(f, 'alertId');
  await act(`/alerts/${alertId}`, 'Alert closed.', (ctx, staff) => staffOps.markDone(ctx, staff, alertId));
}

export async function reachOutTo(f: FormData) {
  const personId = id(f, 'personId');
  await act('/caseload', 'Done.', (ctx, staff) => reachOut(ctx, staff, personId));
}

export async function setEmailAlertsAction(f: FormData) {
  await act('/caseload', 'Saved.', async (ctx, staff) => {
    noDemo(staff);
    const on = str(f, 'on') === 'yes';
    await setEmailAlerts(ctx, staff, on);
    return on ? 'Email alerts are on.' : 'Email alerts are off.';
  });
}

export async function assignAlert(f: FormData) {
  const alertId = id(f, 'alertId');
  const ownerId = str(f, 'ownerId') ? id(f, 'ownerId') : null;
  await act(`/alerts/${alertId}`, 'Assignment saved.', (ctx, staff) => staffOps.assignAlert(ctx, staff, alertId, ownerId));
}

/** Where a visit form returns to: an alert screen it was opened from, or the person's page. Nothing else is accepted. */
function visitBack(f: FormData, personId: number): string {
  const back = str(f, 'back');
  return /^\/alerts\/\d+$/.test(back) ? back : personPage(f, personId);
}

export async function addVisit(f: FormData) {
  const personId = id(f, 'personId');
  await act(visitBack(f, personId), 'Visit saved and the person was texted.', async (ctx, staff) => {
    const input = visitInput(f);
    await staffOps.createAppointment(ctx, staff, personId, input);
    // Keep a provider typed in by hand for next time, so it is a pick from then on.
    if (on(f, 'saveProvider') && input.kind !== 'contact') {
      await saveProvider(ctx, staff, { name: input.provider, type: input.type, place: input.place, phone: input.providerPhone });
    }
  });
}

export async function setCaseManager(f: FormData) {
  const personId = id(f, 'personId');
  const to = str(f, 'caseManagerId') ? id(f, 'caseManagerId') : null;
  await act(personPage(f, personId), 'Case manager saved.', (ctx, staff) => staffOps.assignCaseManager(ctx, staff, personId, to));
}

export async function addProvider(f: FormData) {
  await act('/providers', 'Provider saved.', (ctx, staff) => {
    noDemo(staff);
    return saveProvider(ctx, staff, { name: str(f, 'name'), type: str(f, 'type'), place: str(f, 'place'), phone: str(f, 'phone') });
  });
}

export async function addBulletin(f: FormData) {
  await act('/resources', 'Posted. People can see it now.', (ctx, staff) => {
    noDemo(staff);
    return addBulletinItem(ctx, staff, {
      title: str(f, 'title'), category: str(f, 'category'), area: str(f, 'area'), details: str(f, 'details'), place: str(f, 'place'),
      hours: str(f, 'hours'), phone: str(f, 'phone'), url: str(f, 'url'), expiresOn: str(f, 'expiresOn'),
    });
  });
}

export async function removeBulletin(f: FormData) {
  const postId = id(f, 'postId');
  await act('/resources', 'Post taken down.', (ctx, staff) => {
    noDemo(staff);
    return removeBulletinItem(ctx, staff, postId);
  });
}

export async function editProvider(f: FormData) {
  const providerId = id(f, 'providerId');
  await act('/providers', 'Provider updated.', (ctx, staff) => {
    noDemo(staff);
    return updateProvider(ctx, staff, providerId, { name: str(f, 'name'), type: str(f, 'type'), place: str(f, 'place'), phone: str(f, 'phone') });
  });
}

export async function deleteProvider(f: FormData) {
  const providerId = id(f, 'providerId');
  await act('/providers', 'Provider removed.', (ctx, staff) => {
    noDemo(staff);
    return removeProvider(ctx, staff, providerId);
  });
}

export async function changeVisit(f: FormData) {
  const personId = id(f, 'personId');
  const visitId = id(f, 'visitId');
  const op = str(f, 'op');
  await act(personPage(f, personId), 'Visit updated.', (ctx, staff) => {
    if (op === 'save') return staffOps.updateAppointment(ctx, staff, visitId, visitInput(f));
    if (op === 'cancel') return staffOps.cancelAppointment(ctx, staff, visitId);
    if (op === 'kept' || op === 'missed') return staffOps.recordOutcome(ctx, staff, visitId, op, str(f, 'reason'));
    throw new UserError('Unknown action.');
  });
}

export async function changePerson(f: FormData) {
  const personId = id(f, 'personId');
  const type = str(f, 'type');
  await act(personPage(f, personId), 'Saved.', (ctx, staff) => {
    let change: PersonChange;
    if (type === 'email' || type === 'invite') noDemo(staff);
    if (type === 'details') {
      change = {
        type, name: str(f, 'name'), notes: str(f, 'notes'), backupContact: str(f, 'backupContact'), releasedOn: str(f, 'releasedOn'),
        sharedPhone: on(f, 'sharedPhone'), callsOnly: on(f, 'callsOnly'),
      };
    } else if (type === 'phone') change = { type, phone: str(f, 'phone') };
    else if (type === 'email') change = { type, email: str(f, 'email') };
    else if (type === 'pause' || type === 'resume' || type === 'withdraw' || type === 'invite') change = { type };
    else throw new UserError('Unknown action.');
    return staffOps.updatePerson(ctx, staff, personId, change);
  });
}

export async function requestDeletion(f: FormData) {
  const personId = id(f, 'personId');
  await act(personPage(f, personId), 'Request recorded. Texts have stopped and upcoming visits are cancelled.', (ctx, staff) => {
    noDemo(staff);
    return recordDeletionRequest(ctx, staff, personId);
  });
}

export async function removeData(f: FormData) {
  const personId = id(f, 'personId');
  const back = str(f, 'from') === 'privacy' ? '/privacy' : personPage(f, personId);
  await act(back, 'Personal data removed.', async (ctx, staff) => {
    noDemo(staff);
    if (!on(f, 'sure')) throw new UserError('Tick the box to confirm. Removal cannot be undone.');
    await removePersonData(ctx, staff, personId);
  });
}

export async function saveTemplate(f: FormData) {
  await act(templatePage(str(f, 'key')), 'Draft saved. It is not used until a program manager approves it.', (ctx, staff) => {
    noDemo(staff);
    return saveDraft(ctx, staff, str(f, 'key'), str(f, 'body'));
  });
}

export async function approveWording(f: FormData) {
  const key = str(f, 'key');
  const draft = f.get('templateId') ? id(f, 'templateId') : null;
  await act(templatePage(key), 'Approved.', (ctx, staff) => {
    noDemo(staff);
    return draft ? approveTemplate(ctx, staff, draft) : approveBuiltIn(ctx, staff, key);
  });
}

export type AddPersonState = { error?: string; values?: Record<string, string> };

// Returns the typed values on a problem, so nothing has to be re-entered and no phone number goes into a URL.
export async function addPerson(_prev: AddPersonState, f: FormData): Promise<AddPersonState> {
  const staff = await requireStaff();
  let personId: number;
  try {
    if (str(f, 'email').trim()) noDemo(staff);
    const person = await staffOps.addPerson(ctxFor(staff), staff, {
      name: str(f, 'name'),
      phone: str(f, 'phone'),
      noPhone: on(f, 'noPhone'),
      email: str(f, 'email'),
      consent: on(f, 'consent'),
      sharedPhone: on(f, 'sharedPhone'),
      callsOnly: on(f, 'callsOnly'),
      backupContact: str(f, 'backupContact'),
      releasedOn: str(f, 'releasedOn'),
      appointment: str(f, 'when') ? visitInput(f) : undefined,
    });
    personId = person.id;
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    const values: Record<string, string> = {};
    for (const [k, v] of f.entries()) if (typeof v === 'string') values[k] = v;
    return { error: e.message, values };
  }
  revalidatePath('/caseload');
  redirect(`/people/${personId}?ok=${encodeURIComponent('Added.')}`);
}

export async function arrangeRideFor(f: FormData) {
  const visitId = id(f, 'visitId');
  await act('/rides', 'Done.', (ctx, staff) => arrangeForVisit(ctx, staff, visitId, str(f, 'kind'), { pickupPlace: str(f, 'pickupPlace') }));
}

export async function changeRide(f: FormData) {
  const rideId = id(f, 'rideId');
  await act('/rides', 'Saved.', (ctx, staff) => setRideStatus(ctx, staff, rideId, str(f, 'status')));
}

export async function addNoteEntry(f: FormData) {
  const personId = id(f, 'personId');
  await act(personPage(f, personId), 'Note saved.', (ctx, staff) => addNote(ctx, staff, personId, str(f, 'body'), str(f, 'source') === 'ai' ? 'ai' : 'staff'));
}

export async function removeNoteEntry(f: FormData) {
  const personId = id(f, 'personId');
  const noteId = id(f, 'noteId');
  await act(personPage(f, personId), 'Note removed.', (ctx, staff) => deleteNote(ctx, staff, noteId));
}

/** Only these pages may be sent back to after a form, so nothing else can be put in the address. */
const BACK_PAGES = ['/providers', '/referrals', '/release'];
const backTo = (f: FormData, fallback: string) => (BACK_PAGES.includes(str(f, 'back')) ? str(f, 'back') : fallback);

export async function startNow(f: FormData) {
  const personId = id(f, 'personId');
  await act(backTo(f, personPage(f, personId)), 'Started.', (ctx, staff) => releaseNow(ctx, staff, personId));
}

export async function saveBarrier(f: FormData) {
  const personId = id(f, 'personId');
  await act(personPage(f, personId), 'Saved.', (ctx, staff) =>
    setBarrier(ctx, staff, personId, str(f, 'kind'), str(f, 'status'), str(f, 'note'), str(f, 'ownerId') ? id(f, 'ownerId') : null));
}

export async function addReferralEntry(f: FormData) {
  const personId = id(f, 'personId');
  await act(personPage(f, personId), 'Referral added.', (ctx, staff) =>
    addReferral(ctx, staff, personId, { providerId: str(f, 'providerId') ? id(f, 'providerId') : null, providerName: str(f, 'providerName'), note: str(f, 'note') }));
}

export async function changeReferral(f: FormData) {
  const referralId = id(f, 'referralId');
  const back = f.get('personId') ? personPage(f, id(f, 'personId')) : backTo(f, '/referrals');
  await act(back, 'Saved.', (ctx, staff) => setReferralStatus(ctx, staff, referralId, str(f, 'status'), str(f, 'note')));
}

export async function saveOpenings(f: FormData) {
  const providerId = id(f, 'providerId');
  const raw = str(f, 'openings').trim();
  await act(backTo(f, '/providers'), 'Openings saved.', (ctx, staff) => setOpenings(ctx, staff, providerId, raw === '' ? null : Number(raw)));
}

export async function closeCaseAction(f: FormData) {
  const personId = id(f, 'personId');
  await act(`/people/${personId}`, 'Case closed. Texts have stopped.', (ctx, staff) =>
    closeCase(ctx, staff, personId, str(f, 'reason'), str(f, 'note'), str(f, 'source') === 'ai' ? 'ai' : 'staff'));
}

export async function reopenCaseAction(f: FormData) {
  const personId = id(f, 'personId');
  await act(`/people/${personId}`, 'Case reopened.', (ctx, staff) => reopenCase(ctx, staff, personId));
}

export async function reachOutFromList(f: FormData) {
  const personId = id(f, 'personId');
  await act('/at-risk', 'Done.', (ctx, staff) => reachOut(ctx, staff, personId));
}
