import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/db.js';
import { makeApp, registerUser, resetDb, type TestUser } from './helpers.js';

let app: FastifyInstance;

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

async function createGroup(
  owner: TestUser,
  overrides: Partial<{ name: string; description: string; rules: string; avatarUrl: string }> = {},
) {
  const response = await app.inject({
    method: 'POST',
    url: '/chat/rooms',
    headers: owner.auth,
    payload: {
      name: overrides.name ?? 'चाँद की गली',
      kind: 'GROUP',
      ...(overrides.description ? { description: overrides.description } : {}),
      ...(overrides.rules ? { rules: overrides.rules } : {}),
      ...(overrides.avatarUrl ? { avatarUrl: overrides.avatarUrl } : {}),
    },
  });
  if (response.statusCode !== 201) throw new Error(`group failed: ${response.body}`);
  return response.json() as {
    id: string;
    name: string;
    kind: string;
    rules: string | null;
    avatarUrl: string | null;
    isOwner: boolean;
    inviteCode: string | null;
    memberCount: number;
  };
}

async function inviteCode(roomId: string, member: TestUser): Promise<string> {
  const response = await app.inject({
    method: 'GET',
    url: `/chat/rooms/${roomId}/invite`,
    headers: member.auth,
  });
  expect(response.statusCode).toBe(200);
  return (response.json() as { code: string }).code;
}

async function joinByInvite(code: string, user: TestUser) {
  return app.inject({
    method: 'POST',
    url: `/chat/invites/${code}/join`,
    headers: user.auth,
  });
}

async function addMember(roomId: string, actor: TestUser, userId: string) {
  return app.inject({
    method: 'POST',
    url: `/chat/rooms/${roomId}/members`,
    headers: actor.auth,
    payload: { userId },
  });
}

async function postMessage(roomId: string, user: TestUser, payload: Record<string, unknown>) {
  return app.inject({
    method: 'POST',
    url: `/chat/rooms/${roomId}/messages`,
    headers: user.auth,
    payload,
  });
}

beforeAll(async () => {
  app = await makeApp();
});

beforeEach(async () => {
  await resetDb();
});

afterAll(async () => {
  await app.close();
});

describe('PRD §23 group chatrooms', () => {
  it('lets any reader open a group with a name, photo, description and rules', async () => {
    const owner = await registerUser(app, { displayName: 'समूह मालिक' });
    const upload = await app.inject({
      method: 'POST',
      url: '/uploads/media',
      headers: owner.auth,
      payload: { data: PNG },
    });
    const photo = (upload.json() as { url: string }).url;

    const group = await createGroup(owner, {
      name: 'रात के पाठक',
      description: 'रात में पढ़ने वालों की जगह',
      rules: 'अपशब्द नहीं, विज्ञापन नहीं',
      avatarUrl: photo,
    });

    expect(group.kind).toBe('GROUP');
    expect(group.name).toBe('रात के पाठक');
    expect(group.avatarUrl).toBe(photo);
    expect(group.isOwner).toBe(true);
    expect(group.memberCount).toBe(1);
    expect(group.inviteCode).toBeTruthy();

    const stored = await prisma.chatRoom.findUniqueOrThrow({ where: { id: group.id } });
    expect(stored.description).toBe('रात में पढ़ने वालों की जगह');
    expect(stored.rules).toBe('अपशब्द नहीं, विज्ञापन नहीं');
    expect(stored.status).toBe('ACTIVE');
  });

  it('rejects a one-letter name and lets the owner rename the group', async () => {
    const owner = await registerUser(app);
    const short = await app.inject({
      method: 'POST',
      url: '/chat/rooms',
      headers: owner.auth,
      payload: { name: 'अ', kind: 'GROUP' },
    });
    expect(short.statusCode).toBe(400);

    const group = await createGroup(owner, { name: 'पुराना नाम' });
    const renamed = await app.inject({
      method: 'PATCH',
      url: `/chat/rooms/${group.id}`,
      headers: owner.auth,
      payload: { name: 'नया नाम', rules: 'सिर्फ़ कहानियों की बात' },
    });
    expect(renamed.statusCode).toBe(200);
    const view = renamed.json() as { name: string; rules: string };
    expect(view.name).toBe('नया नाम');
    expect(view.rules).toBe('सिर्फ़ कहानियों की बात');
  });

  it('lets a member join with the invite link and refuses a dead one', async () => {
    const owner = await registerUser(app);
    const reader = await registerUser(app);
    const group = await createGroup(owner);
    const code = await inviteCode(group.id, owner);

    const preview = await app.inject({
      method: 'GET',
      url: `/chat/invites/${code}`,
      headers: reader.auth,
    });
    expect(preview.statusCode).toBe(200);
    const invite = preview.json() as { joined: boolean; name: string; ownerName: string };
    expect(invite.joined).toBe(false);
    expect(invite.name).toBe(group.name);
    const ownerRow = await prisma.user.findUniqueOrThrow({ where: { id: owner.id } });
    expect(invite.ownerName).toBe(ownerRow.displayName);

    const joined = await joinByInvite(code, reader);
    expect(joined.statusCode).toBe(201);
    const room = joined.json() as { isMember: boolean; memberCount: number; canRead: boolean };
    expect(room.isMember).toBe(true);
    expect(room.canRead).toBe(true);
    expect(room.memberCount).toBe(2);

    const dead = await app.inject({
      method: 'GET',
      url: '/chat/invites/not-a-real-code',
      headers: reader.auth,
    });
    expect(dead.statusCode).toBe(404);
  });

  it('hides the room and its messages from people who are not members', async () => {
    const owner = await registerUser(app);
    const outsider = await registerUser(app);
    const group = await createGroup(owner);
    await postMessage(group.id, owner, { body: 'सिर्फ़ सदस्यों के लिए' });

    const view = await app.inject({
      method: 'GET',
      url: `/chat/rooms/${group.id}`,
      headers: outsider.auth,
    });
    expect(view.statusCode).toBe(200);
    expect((view.json() as { canRead: boolean }).canRead).toBe(false);

    const messages = await app.inject({
      method: 'GET',
      url: `/chat/rooms/${group.id}/messages`,
      headers: outsider.auth,
    });
    expect(messages.statusCode).toBe(403);

    const write = await postMessage(group.id, outsider, { body: 'घुसपैठ' });
    expect(write.statusCode).toBe(403);
    expect((write.json() as { error: { code: string } }).error.code).toBe('not_a_member');

    const roster = await app.inject({
      method: 'GET',
      url: `/chat/rooms/${group.id}/members`,
      headers: outsider.auth,
    });
    expect(roster.statusCode).toBe(403);
  });

  it('appoints an admin and lets that admin add and remove members', async () => {
    const owner = await registerUser(app);
    const helper = await registerUser(app);
    const guest = await registerUser(app);
    const group = await createGroup(owner);

    expect((await addMember(group.id, owner, helper.id)).statusCode).toBe(200);
    const promoted = await app.inject({
      method: 'PATCH',
      url: `/chat/rooms/${group.id}/members/${helper.id}`,
      headers: owner.auth,
      payload: { role: 'ADMIN' },
    });
    expect(promoted.statusCode).toBe(200);
    const roles = (promoted.json() as Array<{ role: string }>).map((row) => row.role);
    expect(roles).toContain('ADMIN');
    expect(roles).toContain('OWNER');

    const added = await addMember(group.id, helper, guest.id);
    expect(added.statusCode).toBe(200);
    const rows = added.json() as Array<{ id: string; role: string }>;
    expect(rows.find((row) => row.id === guest.id)?.role).toBe('MEMBER');

    const removed = await app.inject({
      method: 'DELETE',
      url: `/chat/rooms/${group.id}/members/${guest.id}`,
      headers: helper.auth,
    });
    expect(removed.statusCode).toBe(200);
    expect((removed.json() as Array<{ id: string }>).some((row) => row.id === guest.id)).toBe(false);
    const stored = await prisma.chatRoom.findUniqueOrThrow({ where: { id: group.id } });
    expect(stored.memberCount).toBe(2);
  });

  it('keeps the owner safe: only the owner promotes, and nobody removes the owner', async () => {
    const owner = await registerUser(app);
    const member = await registerUser(app);
    const group = await createGroup(owner);
    await addMember(group.id, owner, member.id);

    const promote = await app.inject({
      method: 'PATCH',
      url: `/chat/rooms/${group.id}/members/${member.id}`,
      headers: member.auth,
      payload: { role: 'ADMIN' },
    });
    expect(promote.statusCode).toBe(403);
    expect((promote.json() as { error: { code: string } }).error.code).toBe('owner_only');

    const removeOwner = await app.inject({
      method: 'DELETE',
      url: `/chat/rooms/${group.id}/members/${owner.id}`,
      headers: owner.auth,
    });
    expect(removeOwner.statusCode).toBe(403);
    expect((removeOwner.json() as { error: { code: string } }).error.code).toBe('owner_protected');

    const leave = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${group.id}/leave`,
      headers: owner.auth,
    });
    expect(leave.statusCode).toBe(403);
  });

  it('carries text and media in the same thread', async () => {
    const owner = await registerUser(app);
    const member = await registerUser(app);
    const group = await createGroup(owner);
    await addMember(group.id, owner, member.id);

    const upload = await app.inject({
      method: 'POST',
      url: '/uploads/media',
      headers: owner.auth,
      payload: { data: PNG },
    });
    const photo = (upload.json() as { url: string }).url;

    const withMedia = await postMessage(group.id, owner, {
      body: 'यह तस्वीर देखो',
      mediaUrl: photo,
      mediaType: 'IMAGE',
    });
    expect(withMedia.statusCode).toBe(201);
    const created = withMedia.json() as { mediaUrl: string; mediaType: string };
    expect(created.mediaUrl).toBe(photo);
    expect(created.mediaType).toBe('IMAGE');

    const empty = await postMessage(group.id, owner, { body: '' });
    expect(empty.statusCode).toBe(400);

    const offsite = await postMessage(group.id, owner, {
      body: 'बाहर की तस्वीर',
      mediaUrl: 'https://evil.example.com/x.png',
      mediaType: 'IMAGE',
    });
    expect(offsite.statusCode).toBe(400);

    const thread = await app.inject({
      method: 'GET',
      url: `/chat/rooms/${group.id}/messages`,
      headers: member.auth,
    });
    expect(thread.statusCode).toBe(200);
    const messages = thread.json() as Array<{ mediaUrl: string | null }>;
    expect(messages.some((message) => message.mediaUrl === photo)).toBe(true);
  });

  it('lets the owner mute a member, and a muted member can read but not post', async () => {
    const owner = await registerUser(app);
    const member = await registerUser(app);
    const group = await createGroup(owner);
    await addMember(group.id, owner, member.id);
    await postMessage(group.id, owner, { body: 'नियम याद रखें' });

    const muted = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${group.id}/members/${member.id}/mute`,
      headers: owner.auth,
      payload: { minutes: 60, reason: 'बार-बार विज्ञापन' },
    });
    expect(muted.statusCode).toBe(200);
    const row = (muted.json() as Array<{ id: string; mutedUntil: string | null }>).find(
      (item) => item.id === member.id,
    );
    expect(row?.mutedUntil).toBeTruthy();

    const blocked = await postMessage(group.id, member, { body: 'म्यूट के बाद' });
    expect(blocked.statusCode).toBe(403);
    expect((blocked.json() as { error: { code: string } }).error.code).toBe('muted');

    const stillReads = await app.inject({
      method: 'GET',
      url: `/chat/rooms/${group.id}/messages`,
      headers: member.auth,
    });
    expect(stillReads.statusCode).toBe(200);

    const room = await app.inject({
      method: 'GET',
      url: `/chat/rooms/${group.id}`,
      headers: member.auth,
    });
    expect((room.json() as { mutedUntil: string | null }).mutedUntil).toBeTruthy();

    const unmuted = await app.inject({
      method: 'DELETE',
      url: `/chat/rooms/${group.id}/members/${member.id}/mute`,
      headers: owner.auth,
    });
    expect(unmuted.statusCode).toBe(200);
    expect((await postMessage(group.id, member, { body: 'अब बोल सकता हूँ' })).statusCode).toBe(201);
  });

  it('never mutes the owner and never lets an admin mute another admin', async () => {
    const owner = await registerUser(app);
    const first = await registerUser(app);
    const second = await registerUser(app);
    const group = await createGroup(owner);
    await addMember(group.id, owner, first.id);
    await addMember(group.id, owner, second.id);

    for (const user of [first, second]) {
      await app.inject({
        method: 'PATCH',
        url: `/chat/rooms/${group.id}/members/${user.id}`,
        headers: owner.auth,
        payload: { role: 'ADMIN' },
      });
    }

    const muteOwner = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${group.id}/members/${owner.id}/mute`,
      headers: first.auth,
      payload: { minutes: 30 },
    });
    expect(muteOwner.statusCode).toBe(403);

    const mutePeer = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${group.id}/members/${second.id}/mute`,
      headers: first.auth,
      payload: { minutes: 30 },
    });
    expect(mutePeer.statusCode).toBe(403);
    expect((mutePeer.json() as { error: { code: string } }).error.code).toBe('owner_only');
  });

  it('lets an admin take down a rule-breaking message', async () => {
    const owner = await registerUser(app);
    const admin = await registerUser(app);
    const member = await registerUser(app);
    const group = await createGroup(owner);
    await addMember(group.id, owner, admin.id);
    await addMember(group.id, owner, member.id);
    await app.inject({
      method: 'PATCH',
      url: `/chat/rooms/${group.id}/members/${admin.id}`,
      headers: owner.auth,
      payload: { role: 'ADMIN' },
    });

    const posted = await postMessage(group.id, member, { body: 'गाली-गलौज' });
    const messageId = (posted.json() as { id: string }).id;

    const removed = await app.inject({
      method: 'DELETE',
      url: `/chat/messages/${messageId}`,
      headers: admin.auth,
    });
    expect(removed.statusCode).toBe(200);

    const thread = await app.inject({
      method: 'GET',
      url: `/chat/rooms/${group.id}/messages`,
      headers: member.auth,
    });
    const message = (thread.json() as Array<{ id: string; deleted: boolean; body: string }>).find(
      (row) => row.id === messageId,
    );
    expect(message?.deleted).toBe(true);
    expect(message?.body).toBe('');
  });

  it('takes a group report from members and shows staff a preview', async () => {
    const owner = await registerUser(app);
    const member = await registerUser(app);
    const staff = await registerUser(app);
    await prisma.user.update({ where: { id: staff.id }, data: { role: 'ADMIN' } });
    const group = await createGroup(owner, { rules: 'सम्मान से बात करें' });
    await addMember(group.id, owner, member.id);

    const report = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${group.id}/report`,
      headers: member.auth,
      payload: { reason: 'ABUSE', details: 'एडमिन गाली दे रहा है' },
    });
    expect(report.statusCode).toBe(201);

    const again = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${group.id}/report`,
      headers: member.auth,
      payload: { reason: 'ABUSE' },
    });
    expect(again.statusCode).toBe(409);

    const queue = await app.inject({ method: 'GET', url: '/admin/reports', headers: staff.auth });
    expect(queue.statusCode).toBe(200);
    const rows = queue.json() as Array<{
      targetType: string;
      targetPreview: { kind: string; title: string } | null;
    }>;
    const row = rows.find((item) => item.targetType === 'GROUP');
    expect(row?.targetPreview?.kind).toBe('GROUP');
    expect(row?.targetPreview?.title).toContain(group.name);
  });

  it('lets staff suspend a group, blocks posting, then reinstate it', async () => {
    const owner = await registerUser(app);
    const member = await registerUser(app);
    const staff = await registerUser(app);
    await prisma.user.update({ where: { id: staff.id }, data: { role: 'ADMIN' } });
    const group = await createGroup(owner);
    await addMember(group.id, owner, member.id);

    const groups = await app.inject({ method: 'GET', url: '/admin/groups', headers: staff.auth });
    expect(groups.statusCode).toBe(200);
    expect((groups.json() as Array<{ id: string }>).some((row) => row.id === group.id)).toBe(true);

    const suspend = await app.inject({
      method: 'POST',
      url: `/admin/groups/${group.id}/action`,
      headers: staff.auth,
      payload: { action: 'SUSPEND', note: 'नफ़रत फैलाने वाले संदेश' },
    });
    expect(suspend.statusCode).toBe(200);
    const suspended = suspend.json() as { status: string; suspendedReason: string };
    expect(suspended.status).toBe('SUSPENDED');
    expect(suspended.suspendedReason).toBe('नफ़रत फैलाने वाले संदेश');

    const blocked = await postMessage(group.id, member, { body: 'अभी भी बोलूँ?' });
    expect(blocked.statusCode).toBe(403);
    expect((blocked.json() as { error: { code: string } }).error.code).toBe('group_suspended');

    const readOnly = await app.inject({
      method: 'GET',
      url: `/chat/rooms/${group.id}/messages`,
      headers: member.auth,
    });
    expect(readOnly.statusCode).toBe(200);

    const joinBlocked = await joinByInvite(await inviteCode(group.id, owner), await registerUser(app));
    expect(joinBlocked.statusCode).toBe(403);

    const reinstate = await app.inject({
      method: 'POST',
      url: `/admin/groups/${group.id}/action`,
      headers: staff.auth,
      payload: { action: 'REINSTATE' },
    });
    expect(reinstate.statusCode).toBe(200);
    expect((reinstate.json() as { status: string }).status).toBe('ACTIVE');
    expect((await postMessage(group.id, member, { body: 'फिर से शुरू' })).statusCode).toBe(201);
  });

  it('resolves a group report by suspending the group from the queue', async () => {
    const owner = await registerUser(app);
    const member = await registerUser(app);
    const staff = await registerUser(app);
    await prisma.user.update({ where: { id: staff.id }, data: { role: 'ADMIN' } });
    const group = await createGroup(owner);
    await addMember(group.id, owner, member.id);

    await app.inject({
      method: 'POST',
      url: `/chat/rooms/${group.id}/report`,
      headers: member.auth,
      payload: { reason: 'SPAM' },
    });
    const queue = await app.inject({ method: 'GET', url: '/admin/reports', headers: staff.auth });
    const reportId = (queue.json() as Array<{ id: string; targetType: string }>).find(
      (row) => row.targetType === 'GROUP',
    )!.id;

    const resolved = await app.inject({
      method: 'PATCH',
      url: `/admin/reports/${reportId}`,
      headers: staff.auth,
      payload: { action: 'HIDE_TARGET', note: 'समूह निलंबित' },
    });
    expect(resolved.statusCode).toBe(200);

    const stored = await prisma.chatRoom.findUniqueOrThrow({ where: { id: group.id } });
    expect(stored.status).toBe('SUSPENDED');
    expect(stored.suspendedReason).toBe('समूह निलंबित');
  });

  it('closes the invite door when the owner switches links off', async () => {
    const owner = await registerUser(app);
    const reader = await registerUser(app);
    const group = await createGroup(owner);
    const code = await inviteCode(group.id, owner);

    const off = await app.inject({
      method: 'PATCH',
      url: `/chat/rooms/${group.id}`,
      headers: owner.auth,
      payload: { inviteEnabled: false },
    });
    expect(off.statusCode).toBe(200);

    const blocked = await joinByInvite(code, reader);
    expect(blocked.statusCode).toBe(403);
    expect((blocked.json() as { error: { code: string } }).error.code).toBe('invites_disabled');

    const rotated = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${group.id}/invite/rotate`,
      headers: owner.auth,
    });
    expect(rotated.statusCode).toBe(200);
    const fresh = rotated.json() as { code: string; enabled: boolean };
    expect(fresh.code).not.toBe(code);
    expect(fresh.enabled).toBe(true);
    expect((await joinByInvite(fresh.code, reader)).statusCode).toBe(201);
  });

  it('refuses a group join through the old open-join endpoint', async () => {
    const owner = await registerUser(app);
    const reader = await registerUser(app);
    const group = await createGroup(owner);

    const join = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${group.id}/join`,
      headers: reader.auth,
    });
    expect(join.statusCode).toBe(403);
    expect((join.json() as { error: { code: string } }).error.code).toBe('invite_required');
  });

  it('suggests only follows as people to add', async () => {
    const owner = await registerUser(app);
    const friend = await registerUser(app);
    const stranger = await registerUser(app);
    const group = await createGroup(owner);

    await app.inject({
      method: 'POST',
      url: `/users/${friend.id}/follow`,
      headers: owner.auth,
    });
    await prisma.follow.updateMany({
      where: { followerId: owner.id, followingId: friend.id },
      data: { status: 'ACCEPTED' },
    });

    const contacts = await app.inject({
      method: 'GET',
      url: `/chat/contacts?roomId=${group.id}`,
      headers: owner.auth,
    });
    expect(contacts.statusCode).toBe(200);
    const rows = contacts.json() as Array<{ id: string }>;
    expect(rows.some((row) => row.id === friend.id)).toBe(true);
    expect(rows.some((row) => row.id === stranger.id)).toBe(false);

    await addMember(group.id, owner, friend.id);
    const after = await app.inject({
      method: 'GET',
      url: `/chat/contacts?roomId=${group.id}`,
      headers: owner.auth,
    });
    expect((after.json() as Array<{ id: string }>).some((row) => row.id === friend.id)).toBe(false);
  });

  it('keeps a direct thread private from a reader who is not in it', async () => {
    const first = await registerUser(app);
    const second = await registerUser(app);
    const outsider = await registerUser(app);

    const direct = await app.inject({
      method: 'POST',
      url: '/chat/direct',
      headers: first.auth,
      payload: { userId: second.id },
    });
    expect(direct.statusCode).toBe(201);
    const roomId = (direct.json() as { id: string }).id;

    const write = await postMessage(roomId, outsider, { body: 'बीच में नहीं' });
    expect(write.statusCode).toBe(403);

    const read = await app.inject({
      method: 'GET',
      url: `/chat/rooms/${roomId}/messages`,
      headers: outsider.auth,
    });
    expect(read.statusCode).toBe(403);
  });

  it('leaves a group without taking the room with it', async () => {
    const owner = await registerUser(app);
    const member = await registerUser(app);
    const group = await createGroup(owner);
    await addMember(group.id, owner, member.id);

    const left = await app.inject({
      method: 'POST',
      url: `/chat/rooms/${group.id}/leave`,
      headers: member.auth,
    });
    expect(left.statusCode).toBe(200);

    const stored = await prisma.chatRoom.findUniqueOrThrow({ where: { id: group.id } });
    expect(stored.memberCount).toBe(1);

    const view = await app.inject({
      method: 'GET',
      url: `/chat/rooms/${group.id}`,
      headers: member.auth,
    });
    expect((view.json() as { canRead: boolean }).canRead).toBe(false);
  });
});
