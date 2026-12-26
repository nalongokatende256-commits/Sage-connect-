import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  auth,
  buildDmThreadId,
  db,
  handleFirestoreError,
  hashContactIdentifier,
  OperationType,
} from './firebase';
import {
  AnnouncementItem,
  CallMode,
  CallSession,
  CallStatus,
  CompanyInfo,
  CompanyWorkspace,
  ContactEntry,
  DepartmentItem,
  DirectMessage,
  EventItem,
  GroupItem,
  GroupPost,
  isAdminOrOwnerRole,
  isModeratorOrAboveRole,
  LiveUserLocation,
  MatchedContactResult,
  MemberPreferences,
  MemberProfile,
  MessageAttachment,
  MessageReportItem,
  OrgRole,
  PresenceStatus,
  ProjectBoardItem,
  TaskItem,
  UserOrgMembership,
} from './types';
import { emptyWorkspace } from './storage';

const SUPER_ADMIN_EMAIL = 'nalongokatende256@gmail.com';
const PALETTE = ['#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4'];

export function computeInitials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .map((p) => p[0])
      .join('')
      .toUpperCase()
      .slice(0, 2) || 'MB'
  );
}

function pickColor(seed: string): string {
  let sum = 0;
  for (let i = 0; i < seed.length; i++) sum += seed.charCodeAt(i);
  return PALETTE[sum % PALETTE.length];
}

export function cleanUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

export async function syncContactHashes(user: User, displayName: string, initials: string, color: string, phone?: string) {
  const ops: Promise<void>[] = [];
  const email = user.email || '';
  if (email) {
    const emailHash = await hashContactIdentifier('email', email);
    if (emailHash) {
      ops.push(
        setDoc(doc(db, 'directoryIndex', emailHash), {
          uid: user.uid,
          displayName,
          initials,
          color,
          updatedAt: serverTimestamp(),
        })
      );
    }
  }
  if (phone) {
    const phoneHash = await hashContactIdentifier('phone', phone);
    if (phoneHash) {
      ops.push(
        setDoc(doc(db, 'directoryIndex', phoneHash), {
          uid: user.uid,
          displayName,
          initials,
          color,
          updatedAt: serverTimestamp(),
        })
      );
    }
  }
  await Promise.all(ops);
}

export async function ensureUserProfileDocs(
  user: User,
  overrides?: { displayName?: string; phone?: string; bio?: string; activeOrgId?: string }
) {
  const displayName = (overrides?.displayName || user.displayName || user.email?.split('@')[0] || 'Member').slice(0, 80);
  const initials = computeInitials(displayName);
  const color = pickColor(user.uid);
  const pubRef = doc(db, 'users', user.uid);
  const privRef = doc(db, 'users', user.uid, 'private', 'info');

  const [pubSnap, privSnap] = await Promise.all([getDoc(pubRef), getDoc(privRef)]);
  if (!pubSnap.exists()) {
    await setDoc(pubRef, {
      uid: user.uid,
      displayName,
      initials,
      color,
      bio: overrides?.bio || '',
      presence: 'online',
      activeOrgId: overrides?.activeOrgId || '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else if (overrides?.activeOrgId || overrides?.displayName || overrides?.bio !== undefined) {
    await updateDoc(
      pubRef,
      cleanUndefined({
        displayName: overrides?.displayName ? displayName : undefined,
        initials: overrides?.displayName ? initials : undefined,
        bio: overrides?.bio,
        activeOrgId: overrides?.activeOrgId,
        presence: 'online',
        updatedAt: serverTimestamp(),
      })
    );
  }

  if (!privSnap.exists()) {
    await setDoc(privRef, {
      uid: user.uid,
      email: user.email || '',
      phone: overrides?.phone || '',
      systemActive: true,
      soundEnabled: true,
      compactMode: false,
      showPresence: true,
      presenceStatus: 'online',
      mutedThreadIds: [],
      blockedMemberIds: [],
      savedMessages: [],
      updatedAt: serverTimestamp(),
    });
  }

  await syncContactHashes(user, displayName, initials, color, overrides?.phone).catch(() => undefined);
}

export async function listDirectoryOrgs(): Promise<CompanyInfo[]> {
  try {
    const q = query(collection(db, 'orgs'), where('visibility', '==', 'directory'), limit(40));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        name: String(data.name || 'Organization'),
        industry: String(data.industry || 'General'),
        description: String(data.description || ''),
        visibility: (data.visibility as 'directory' | 'private') || 'directory',
        createdByMemberId: String(data.createdBy || ''),
        memberCount: Number(data.memberCount || 1),
        createdAt: typeof data.createdAt?.toDate === 'function' ? data.createdAt.toDate().toISOString() : new Date().toISOString(),
      };
    });
  } catch {
    return [];
  }
}

export async function listUserOrgMemberships(uid: string): Promise<UserOrgMembership[]> {
  try {
    const snap = await getDocs(query(collection(db, 'users', uid, 'orgRefs'), limit(30)));
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        orgId: d.id,
        orgName: String(data.orgName || 'Organization'),
        industry: String(data.industry || 'General'),
        role: (data.role as OrgRole) || 'Member',
        position: String(data.position || 'Team Member'),
        departmentId: data.departmentId ? String(data.departmentId) : undefined,
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `users/${uid}/orgRefs`);
  }
}

export async function createOrganizationInFirestore(
  user: User,
  input: { name: string; industry: string; description?: string; fullName: string; phone?: string; position?: string }
): Promise<{ org: CompanyInfo; member: MemberProfile }> {
  const orgId = `org_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const displayName = input.fullName.trim() || user.displayName || 'Owner';
  const initials = computeInitials(displayName);
  const color = pickColor(user.uid);
  const isSuper = (user.email || '').toLowerCase() === SUPER_ADMIN_EMAIL;
  const assignedRole: OrgRole = isSuper ? 'Super administrator' : 'Organization owner';
  const position = (input.position || 'Organization Owner & CEO').trim();

  await ensureUserProfileDocs(user, { displayName, phone: input.phone, activeOrgId: orgId });

  const batch = writeBatch(db);
  batch.set(doc(db, 'orgs', orgId), {
    id: orgId,
    name: input.name.trim(),
    industry: input.industry.trim() || 'General',
    description: (input.description || '').trim(),
    visibility: 'directory',
    createdBy: user.uid,
    memberCount: 1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'orgs', orgId, 'members', user.uid), {
    uid: user.uid,
    orgId,
    displayName,
    initials,
    color,
    role: assignedRole,
    position,
    departmentId: '',
    presence: 'online',
    bio: '',
    assignedBy: user.uid,
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'users', user.uid, 'orgRefs', orgId), {
    orgId,
    orgName: input.name.trim(),
    industry: input.industry.trim() || 'General',
    role: assignedRole,
    position,
    joinedAt: serverTimestamp(),
  });

  const defaultBoardId = `board_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
  batch.set(doc(db, 'orgs', orgId, 'boards', defaultBoardId), {
    id: defaultBoardId,
    orgId,
    name: 'Main Operations Board',
    description: 'Primary team project board and deadlines',
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `orgs/${orgId}`);
  }

  return {
    org: {
      id: orgId,
      name: input.name.trim(),
      industry: input.industry.trim() || 'General',
      description: (input.description || '').trim(),
      visibility: 'directory',
      createdByMemberId: user.uid,
      memberCount: 1,
      createdAt: new Date().toISOString(),
    },
    member: {
      id: user.uid,
      companyId: orgId,
      fullName: displayName,
      loginId: user.email || user.uid,
      phone: input.phone || '',
      bio: '',
      role: assignedRole,
      position,
      presence: 'online',
      initials,
      color,
      createdAt: new Date().toISOString(),
    },
  };
}

export async function joinOrganizationInFirestore(
  user: User,
  orgId: string,
  input: { fullName: string; phone?: string; requestedRole?: 'Member' | 'Guest' }
): Promise<{ org: CompanyInfo; member: MemberProfile }> {
  const orgRef = doc(db, 'orgs', orgId);
  const orgSnap = await getDoc(orgRef);
  if (!orgSnap.exists()) {
    throw new Error('Selected organization was not found.');
  }
  const orgData = orgSnap.data();
  const displayName = input.fullName.trim() || user.displayName || 'Member';
  const initials = computeInitials(displayName);
  const color = pickColor(user.uid);
  const role: OrgRole = input.requestedRole === 'Guest' ? 'Guest' : 'Member';
  const position = role === 'Guest' ? 'Guest Collaborator' : 'Team Member';

  await ensureUserProfileDocs(user, { displayName, phone: input.phone, activeOrgId: orgId });

  const memberRef = doc(db, 'orgs', orgId, 'members', user.uid);
  const existingMember = await getDoc(memberRef);

  if (!existingMember.exists()) {
    const batch = writeBatch(db);
    batch.set(memberRef, {
      uid: user.uid,
      orgId,
      displayName,
      initials,
      color,
      role,
      position,
      departmentId: '',
      presence: 'online',
      bio: '',
      assignedBy: user.uid,
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'users', user.uid, 'orgRefs', orgId), {
      orgId,
      orgName: String(orgData.name || 'Organization'),
      industry: String(orgData.industry || 'General'),
      role,
      position,
      joinedAt: serverTimestamp(),
    });
    batch.update(orgRef, {
      memberCount: increment(1),
      updatedAt: serverTimestamp(),
    });
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `orgs/${orgId}/members/${user.uid}`);
    }
  }

  const finalSnap = await getDoc(memberRef);
  const mData = finalSnap.data() || {};
  return {
    org: {
      id: orgId,
      name: String(orgData.name || 'Organization'),
      industry: String(orgData.industry || 'General'),
      description: String(orgData.description || ''),
      visibility: (orgData.visibility as 'directory' | 'private') || 'directory',
      createdByMemberId: String(orgData.createdBy || ''),
      memberCount: Number(orgData.memberCount || 1),
      createdAt: new Date().toISOString(),
    },
    member: {
      id: user.uid,
      companyId: orgId,
      fullName: String(mData.displayName || displayName),
      loginId: user.email || user.uid,
      phone: input.phone || '',
      bio: String(mData.bio || ''),
      role: (mData.role as OrgRole) || role,
      position: String(mData.position || position),
      departmentId: mData.departmentId ? String(mData.departmentId) : undefined,
      presence: (mData.presence as PresenceStatus) || 'online',
      initials: String(mData.initials || initials),
      color: String(mData.color || color),
      createdAt: new Date().toISOString(),
    },
  };
}

export async function loadOrganizationWorkspace(
  orgId: string,
  user: User
): Promise<{
  org: CompanyInfo;
  currentMember: MemberProfile;
  members: MemberProfile[];
  workspace: CompanyWorkspace;
  myPrefs: MemberPreferences;
}> {
  const orgSnap = await getDoc(doc(db, 'orgs', orgId));
  if (!orgSnap.exists()) {
    await deleteDoc(doc(db, 'users', user.uid, 'orgRefs', orgId)).catch(() => undefined);
    throw new Error('Organization not found.');
  }
  const orgData = orgSnap.data();
  const isSuper = (user.email || '').toLowerCase() === SUPER_ADMIN_EMAIL;
  const myMemberSnap = await getDoc(doc(db, 'orgs', orgId, 'members', user.uid)).catch(() => null);
  if (!myMemberSnap?.exists() && !isSuper) {
    await deleteDoc(doc(db, 'users', user.uid, 'orgRefs', orgId)).catch(() => undefined);
    throw new Error('You do not have active membership in this organization.');
  }
  const myRole = myMemberSnap?.exists()
    ? String(myMemberSnap.data()?.role || 'Member')
    : isSuper
    ? 'Super administrator'
    : 'Member';
  const canReadReports = isSuper || isModeratorOrAboveRole(myRole);
  const canReadAllPrivateGroups = isSuper || isAdminOrOwnerRole(myRole);

  const [
    membersSnap,
    deptsSnap,
    groupsSnap,
    groupRefsSnap,
    annsSnap,
    boardsSnap,
    tasksSnap,
    eventsSnap,
    reportsSnap,
    sharedSnap,
    privSnap,
    contactsSnap,
  ] = await Promise.all([
    getDocs(query(collection(db, 'orgs', orgId, 'members'), limit(100))),
    getDocs(query(collection(db, 'orgs', orgId, 'departments'), limit(50))),
    getDocs(query(collection(db, 'orgs', orgId, 'groups'), where('visibility', '==', 'public'), limit(50))).catch(() => null),
    getDocs(query(collection(db, 'users', user.uid, 'groupRefs'), where('orgId', '==', orgId), limit(50))).catch(() => null),
    getDocs(query(collection(db, 'orgs', orgId, 'announcements'), limit(50))),
    getDocs(query(collection(db, 'orgs', orgId, 'boards'), limit(30))),
    getDocs(query(collection(db, 'orgs', orgId, 'tasks'), limit(150))),
    getDocs(query(collection(db, 'orgs', orgId, 'events'), limit(100))),
    canReadReports
      ? getDocs(query(collection(db, 'orgs', orgId, 'reports'), limit(50))).catch(() => null)
      : Promise.resolve(null),
    getDoc(doc(db, 'orgs', orgId, 'workspace', 'shared')).catch(() => null),
    getDoc(doc(db, 'users', user.uid, 'private', 'info')).catch(() => null),
    getDocs(query(collection(db, 'users', user.uid, 'contacts'), limit(150))).catch(() => null),
  ]);

  const members: MemberProfile[] = membersSnap.docs.map((d) => {
    const m = d.data();
    return {
      id: d.id,
      companyId: orgId,
      fullName: String(m.displayName || 'Member'),
      loginId: d.id === user.uid ? user.email || d.id : d.id,
      bio: String(m.bio || ''),
      role: (m.role as OrgRole) || 'Member',
      position: String(m.position || 'Team Member'),
      departmentId: m.departmentId ? String(m.departmentId) : undefined,
      presence: (m.presence as PresenceStatus) || 'online',
      initials: String(m.initials || 'MB'),
      color: String(m.color || '#3b82f6'),
      createdAt: typeof m.joinedAt?.toDate === 'function' ? m.joinedAt.toDate().toISOString() : new Date().toISOString(),
    };
  });

  const privData = privSnap?.exists() ? privSnap.data() : {};
  const myPrefs: MemberPreferences = {
    systemActive: privData?.systemActive ?? true,
    soundEnabled: privData?.soundEnabled ?? true,
    compactMode: privData?.compactMode ?? false,
    showPresence: privData?.showPresence ?? true,
    locationSharingEnabled: privData?.locationSharingEnabled ?? true,
    clearedCallsBefore: privData?.clearedCallsBefore ? String(privData.clearedCallsBefore) : undefined,
    presenceStatus: (privData?.presenceStatus as PresenceStatus) || 'online',
    mutedThreadIds: Array.isArray(privData?.mutedThreadIds) ? privData.mutedThreadIds : [],
    blockedMemberIds: Array.isArray(privData?.blockedMemberIds) ? privData.blockedMemberIds : [],
    savedMessages: Array.isArray(privData?.savedMessages) ? privData.savedMessages : [],
    hiddenCallIds: Array.isArray(privData?.hiddenCallIds) ? privData.hiddenCallIds.map(String) : [],
    hiddenMessageIds: Array.isArray(privData?.hiddenMessageIds) ? privData.hiddenMessageIds.map(String) : [],
    clearedThreadsBefore:
      privData?.clearedThreadsBefore && typeof privData.clearedThreadsBefore === 'object'
        ? (privData.clearedThreadsBefore as Record<string, string>)
        : {},
  };

  let currentMember = members.find((m) => m.id === user.uid);
  if (!currentMember) {
    const isSuper = (user.email || '').toLowerCase() === SUPER_ADMIN_EMAIL;
    currentMember = {
      id: user.uid,
      companyId: orgId,
      fullName: user.displayName || user.email?.split('@')[0] || 'Member',
      loginId: user.email || user.uid,
      phone: String(privData?.phone || ''),
      bio: '',
      role: isSuper ? 'Super administrator' : 'Member',
      position: isSuper ? 'Super administrator' : 'Member',
      presence: myPrefs.presenceStatus || 'online',
      initials: computeInitials(user.displayName || 'Member'),
      color: pickColor(user.uid),
      createdAt: new Date().toISOString(),
    };
  } else {
    currentMember.phone = String(privData?.phone || '');
    currentMember.presence = myPrefs.presenceStatus || currentMember.presence;
  }

  const departments: DepartmentItem[] = deptsSnap.docs.map((d) => {
    const x = d.data();
    return {
      id: d.id,
      orgId,
      name: String(x.name || 'Department'),
      description: String(x.description || ''),
      leadUid: x.leadUid ? String(x.leadUid) : undefined,
      createdBy: String(x.createdBy || ''),
      createdAt: typeof x.createdAt?.toDate === 'function' ? x.createdAt.toDate().toISOString() : new Date().toISOString(),
    };
  });

  const publicGroupDocs = groupsSnap ? groupsSnap.docs : [];
  const publicIds = new Set(publicGroupDocs.map((d) => d.id));
  const extraGroupSnaps = groupRefsSnap
    ? await Promise.all(
        groupRefsSnap.docs
          .filter((r) => !publicIds.has(String(r.data().groupId || r.id)))
          .map(async (r) => {
            const gId = String(r.data().groupId || r.id);
            if (!canReadAllPrivateGroups) {
              const gmSnap = await getDoc(doc(db, 'orgs', orgId, 'groups', gId, 'members', user.uid)).catch(() => null);
              if (!gmSnap?.exists()) {
                await deleteDoc(doc(db, 'users', user.uid, 'groupRefs', gId)).catch(() => undefined);
                return null;
              }
            }
            return getDoc(doc(db, 'orgs', orgId, 'groups', gId)).catch(() => null);
          })
      )
    : [];
  const allGroupDocs = [
    ...publicGroupDocs,
    ...extraGroupSnaps.filter((s): s is NonNullable<typeof s> => Boolean(s && s.exists())),
  ];

  const groups: GroupItem[] = await Promise.all(
    allGroupDocs.map(async (d) => {
      const x = d.data() || {};
      const [gMembersSnap, gPostsSnap] = await Promise.all([
        getDocs(query(collection(db, 'orgs', orgId, 'groups', d.id, 'members'), limit(100))).catch(() => null),
        getDocs(query(collection(db, 'orgs', orgId, 'groups', d.id, 'posts'), orderBy('createdAt', 'asc'), limit(80))).catch(() => null),
      ]);
      const gMembers = gMembersSnap ? gMembersSnap.docs : [];
      const memberIds = gMembers.map((gm) => gm.id);
      const adminIds = gMembers.filter((gm) => gm.data().role === 'admin').map((gm) => gm.id);
      const posts: GroupPost[] = gPostsSnap
        ? gPostsSnap.docs.map((gp) => {
            const p = gp.data();
            return {
              id: gp.id,
              authorUid: String(p.authorUid || ''),
              author: String(p.authorName || 'Member'),
              text: String(p.text || ''),
              sticker: p.sticker ? String(p.sticker) : undefined,
              attachment: p.attachment as MessageAttachment | undefined,
              replyToId: p.replyToId ? String(p.replyToId) : undefined,
              replyPreview: p.replyPreview ? String(p.replyPreview) : undefined,
              threadParentId: p.threadParentId ? String(p.threadParentId) : undefined,
              forwardedFrom: p.forwardedFrom ? String(p.forwardedFrom) : undefined,
              reactions: (p.reactions as Record<string, string[]>) || {},
              pinned: Boolean(p.pinned),
              editedAt: p.editedAt ? String(p.editedAt) : undefined,
              deleted: Boolean(p.deleted),
              readBy: Array.isArray(p.readBy) ? p.readBy : [],
              time: typeof p.createdAt?.toDate === 'function' ? p.createdAt.toDate().toISOString() : new Date().toISOString(),
            };
          })
        : [];
      return {
        id: d.id,
        name: String(x.name || 'Group'),
        topic: String(x.topic || ''),
        visibility: (x.visibility as 'public' | 'private') || 'public',
        canPost: (x.canPost as 'all' | 'admins_only') || 'all',
        canInvite: (x.canInvite as 'all' | 'admins_only') || 'all',
        allowMedia: x.allowMedia !== false,
        adminIds,
        memberIds,
        posts,
      };
    })
  );

  const announcements: AnnouncementItem[] = annsSnap.docs.map((d) => {
    const x = d.data();
    return {
      id: d.id,
      title: String(x.title || ''),
      message: String(x.message || ''),
      audience: String(x.audience || 'all'),
      pinned: Boolean(x.pinned),
      author: String(x.authorName || 'Admin'),
      createdAt: typeof x.createdAt?.toDate === 'function' ? x.createdAt.toDate().toISOString() : new Date().toISOString(),
    };
  });

  const boards: ProjectBoardItem[] = boardsSnap.docs.map((d) => {
    const x = d.data();
    return {
      id: d.id,
      orgId,
      name: String(x.name || 'Board'),
      description: String(x.description || ''),
      departmentId: x.departmentId ? String(x.departmentId) : undefined,
      createdBy: String(x.createdBy || ''),
      createdAt: typeof x.createdAt?.toDate === 'function' ? x.createdAt.toDate().toISOString() : new Date().toISOString(),
    };
  });

  const tasks: TaskItem[] = tasksSnap.docs.map((d) => {
    const x = d.data();
    return {
      id: d.id,
      boardId: String(x.boardId || boards[0]?.id || ''),
      column: (x.column as TaskItem['column']) || (x.done ? 'done' : 'todo'),
      title: String(x.title || ''),
      description: String(x.description || ''),
      priority: (x.priority as TaskItem['priority']) || 'medium',
      done: Boolean(x.done),
      progress: Number(x.progress ?? (x.done ? 100 : 0)),
      due: String(x.dueDate || ''),
      reminderMinutes: typeof x.reminderMinutes === 'number' ? x.reminderMinutes : 60,
      assigneeUid: x.assigneeUid ? String(x.assigneeUid) : undefined,
      assigneeName: String(x.assigneeName || 'Unassigned'),
    };
  });

  const events: EventItem[] = eventsSnap.docs.map((d) => {
    const x = d.data();
    return {
      id: d.id,
      title: String(x.title || ''),
      date: String(x.date || ''),
      startTime: x.startTime ? String(x.startTime) : '09:00',
      location: String(x.location || ''),
      category: (x.category as EventItem['category']) || 'meeting',
      reminderMinutes: typeof x.reminderMinutes === 'number' ? x.reminderMinutes : 30,
      rsvpMemberIds: Array.isArray(x.rsvpMemberIds) ? x.rsvpMemberIds : [],
    };
  });

  const reports: MessageReportItem[] = reportsSnap
    ? reportsSnap.docs.map((d) => {
        const x = d.data();
        return {
          id: d.id,
          orgId,
          contextType: (x.contextType as 'dm' | 'group') || 'group',
          contextId: String(x.contextId || ''),
          messageId: String(x.messageId || ''),
          excerpt: String(x.excerpt || ''),
          reportedMemberId: String(x.reportedMemberId || ''),
          reporterId: String(x.reporterId || ''),
          reporterName: String(x.reporterName || 'Member'),
          reason: String(x.reason || ''),
          status: (x.status as 'open' | 'resolved') || 'open',
          createdAt: typeof x.createdAt?.toDate === 'function' ? x.createdAt.toDate().toISOString() : new Date().toISOString(),
        };
      })
    : [];

  const savedContacts: ContactEntry[] = contactsSnap
    ? contactsSnap.docs.map((d) => {
        const c = d.data();
        return {
          id: d.id,
          name: String(c.name || 'Contact'),
          phone: String(c.phone || ''),
          email: c.email ? String(c.email) : undefined,
          matchedUid: c.matchedUid ? String(c.matchedUid) : undefined,
        };
      })
    : [];

  const base = emptyWorkspace();
  const shared = sharedSnap?.exists() ? (sharedSnap.data() as Partial<CompanyWorkspace>) : {};

  return {
    org: {
      id: orgId,
      name: String(orgData.name || 'Organization'),
      industry: String(orgData.industry || 'General'),
      description: String(orgData.description || ''),
      visibility: (orgData.visibility as 'directory' | 'private') || 'directory',
      createdByMemberId: String(orgData.createdBy || ''),
      memberCount: members.length || Number(orgData.memberCount || 1),
      createdAt: new Date().toISOString(),
    },
    currentMember,
    members,
    myPrefs,
    workspace: {
      ...base,
      ...shared,
      departments,
      boards,
      groups,
      announcements,
      tasks,
      events,
      reports,
      memberSettings: {
        [user.uid]: myPrefs,
      },
      memberContacts: {
        [user.uid]: savedContacts,
      },
    },
  };
}

export async function saveSharedWorkspaceData(orgId: string, workspace: CompanyWorkspace) {
  const payload = cleanUndefined({
    documents: workspace.documents.slice(0, 40),
    learnModules: workspace.learnModules.slice(0, 60),
    quizQuestions: workspace.quizQuestions.slice(0, 60),
    quizBestScores: workspace.quizBestScores,
    stories: workspace.stories.slice(0, 60),
    marketplace: workspace.marketplace.slice(0, 50),
    helpPosts: workspace.helpPosts.slice(0, 50),
    jobOpenings: workspace.jobOpenings.slice(0, 40),
    expenses: workspace.expenses.slice(0, 100),
    habits: workspace.habits.slice(0, 60),
    flashcards: workspace.flashcards.slice(0, 80),
    healthLogs: workspace.healthLogs,
    updatedAt: serverTimestamp(),
  });
  await setDoc(doc(db, 'orgs', orgId, 'workspace', 'shared'), payload, { merge: true });
}

export async function saveUserPrivatePrefs(uid: string, patch: Partial<MemberPreferences> & { phone?: string }) {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) return;
  const sanitized: Record<string, unknown> = {};
  if (patch.phone !== undefined) sanitized.phone = String(patch.phone).slice(0, 40);
  if (patch.systemActive !== undefined) sanitized.systemActive = Boolean(patch.systemActive);
  if (patch.soundEnabled !== undefined) sanitized.soundEnabled = Boolean(patch.soundEnabled);
  if (patch.compactMode !== undefined) sanitized.compactMode = Boolean(patch.compactMode);
  if (patch.showPresence !== undefined) sanitized.showPresence = Boolean(patch.showPresence);
  if (patch.locationSharingEnabled !== undefined) {
    sanitized.locationSharingEnabled = Boolean(patch.locationSharingEnabled);
  }
  if (patch.clearedCallsBefore !== undefined) {
    sanitized.clearedCallsBefore = String(patch.clearedCallsBefore).slice(0, 40);
  }
  if (patch.presenceStatus !== undefined) sanitized.presenceStatus = patch.presenceStatus;
  if (patch.mutedThreadIds !== undefined) {
    sanitized.mutedThreadIds = patch.mutedThreadIds.slice(0, 200).map((s) => String(s).slice(0, 260));
  }
  if (patch.blockedMemberIds !== undefined) {
    sanitized.blockedMemberIds = patch.blockedMemberIds.slice(0, 200).map((s) => String(s).slice(0, 128));
  }
  if (patch.savedMessages !== undefined) {
    sanitized.savedMessages = patch.savedMessages.slice(0, 200);
  }
  if (patch.hiddenCallIds !== undefined) {
    sanitized.hiddenCallIds = patch.hiddenCallIds
      .filter((s) => typeof s === 'string' && s.length > 0)
      .map((s) => s.slice(0, 128))
      .slice(-400);
  }
  if (patch.hiddenMessageIds !== undefined) {
    sanitized.hiddenMessageIds = patch.hiddenMessageIds
      .filter((s) => typeof s === 'string' && s.length > 0)
      .map((s) => s.slice(0, 128))
      .slice(-400);
  }
  if (patch.clearedThreadsBefore !== undefined) {
    const entries = Object.entries(patch.clearedThreadsBefore)
      .filter(([k, v]) => k.length > 0 && typeof v === 'string')
      .slice(-150);
    sanitized.clearedThreadsBefore = Object.fromEntries(
      entries.map(([k, v]) => [k.slice(0, 260), String(v).slice(0, 40)])
    );
  }

  const privRef = doc(db, 'users', uid, 'private', 'info');
  try {
    const existing = await getDoc(privRef);
    if (existing.exists()) {
      await updateDoc(privRef, cleanUndefined({ ...sanitized, updatedAt: serverTimestamp() }));
    } else {
      await setDoc(
        privRef,
        cleanUndefined({
          uid,
          email: (auth.currentUser.email || '').slice(0, 160),
          systemActive: true,
          soundEnabled: true,
          ...sanitized,
          updatedAt: serverTimestamp(),
        })
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/private/info`);
  }
}

export async function updateMemberProfileInFirestore(
  user: User,
  orgId: string,
  patch: { fullName: string; phone: string; bio: string; color: string; presence: PresenceStatus }
) {
  const initials = computeInitials(patch.fullName);
  const pubRef = doc(db, 'users', user.uid);
  const privRef = doc(db, 'users', user.uid, 'private', 'info');
  const memberRef = orgId ? doc(db, 'orgs', orgId, 'members', user.uid) : null;

  const [pubSnap, privSnap, memberSnap] = await Promise.all([
    getDoc(pubRef).catch(() => null),
    getDoc(privRef).catch(() => null),
    memberRef ? getDoc(memberRef).catch(() => null) : Promise.resolve(null),
  ]);

  const batch = writeBatch(db);
  if (pubSnap?.exists()) {
    batch.update(pubRef, {
      displayName: patch.fullName.slice(0, 80),
      initials,
      color: patch.color,
      bio: patch.bio.slice(0, 280),
      presence: patch.presence,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(pubRef, {
      uid: user.uid,
      displayName: patch.fullName.slice(0, 80),
      initials,
      color: patch.color,
      bio: patch.bio.slice(0, 280),
      presence: patch.presence,
      activeOrgId: orgId || '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (privSnap?.exists()) {
    batch.update(privRef, {
      phone: patch.phone.slice(0, 40),
      presenceStatus: patch.presence,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(privRef, {
      uid: user.uid,
      email: (user.email || '').slice(0, 160),
      phone: patch.phone.slice(0, 40),
      systemActive: true,
      soundEnabled: true,
      presenceStatus: patch.presence,
      updatedAt: serverTimestamp(),
    });
  }

  if (memberRef && memberSnap?.exists()) {
    batch.update(memberRef, {
      displayName: patch.fullName.slice(0, 80),
      initials,
      color: patch.color,
      bio: patch.bio.slice(0, 280),
      presence: patch.presence,
      updatedAt: serverTimestamp(),
    });
  }

  await batch.commit();
  await syncContactHashes(user, patch.fullName, initials, patch.color, patch.phone).catch(() => undefined);
}

export async function assignOrgMemberRole(
  actorUid: string,
  orgId: string,
  orgName: string,
  industry: string,
  targetUid: string,
  input: { displayName: string; role: OrgRole; position: string; departmentId?: string }
) {
  const initials = computeInitials(input.displayName);
  const color = pickColor(targetUid);
  const ref = doc(db, 'orgs', orgId, 'members', targetUid);
  const existing = await getDoc(ref);
  if (!existing.exists()) {
    const batch = writeBatch(db);
    batch.set(ref, {
      uid: targetUid,
      orgId,
      displayName: input.displayName,
      initials,
      color,
      role: input.role,
      position: input.position,
      departmentId: input.departmentId || '',
      presence: 'online',
      bio: '',
      assignedBy: actorUid,
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'users', targetUid, 'orgRefs', orgId), {
      orgId,
      orgName,
      industry,
      role: input.role,
      position: input.position,
      joinedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'orgs', orgId), { memberCount: increment(1), updatedAt: serverTimestamp() });
    await batch.commit();
  } else {
    await updateDoc(ref, {
      role: input.role,
      position: input.position,
      departmentId: input.departmentId || '',
      assignedBy: actorUid,
      updatedAt: serverTimestamp(),
    });
  }
}

export async function removeOrgMember(orgId: string, targetUid: string) {
  await deleteDoc(doc(db, 'orgs', orgId, 'members', targetUid));
}

export async function listDirectoryPeople(myUid: string): Promise<MemberProfile[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'users'), where('activeOrgId', '>=', ''), limit(60))
    );
    return snap.docs
      .filter((d) => d.id !== myUid)
      .map((d) => {
        const u = d.data();
        const displayName = String(u.displayName || 'Sage Connect Member');
        return {
          id: d.id,
          companyId: String(u.activeOrgId || ''),
          fullName: displayName,
          loginId: d.id,
          bio: String(u.bio || ''),
          role: 'Member' as OrgRole,
          position: u.activeOrgId ? 'Sage Connect Member' : 'Direct Connection',
          presence: (u.presence as PresenceStatus) || 'online',
          initials: String(u.initials || computeInitials(displayName)),
          color: String(u.color || pickColor(d.id)),
          createdAt: new Date().toISOString(),
        };
      });
  } catch {
    return [];
  }
}

export async function lookupUserByIdentifier(identifier: string): Promise<MemberProfile | null> {
  const clean = identifier.trim();
  if (!clean) return null;
  const kind: 'email' | 'phone' = clean.includes('@') ? 'email' : 'phone';
  const hash = await hashContactIdentifier(kind, clean);
  if (!hash) return null;
  try {
    const snap = await getDoc(doc(db, 'directoryIndex', hash));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      id: String(d.uid),
      companyId: '',
      fullName: String(d.displayName || clean),
      loginId: clean,
      role: 'Member',
      position: 'Sage Connect User',
      initials: String(d.initials || computeInitials(clean)),
      color: String(d.color || '#3b82f6'),
      createdAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export async function matchContactsInFirestore(contacts: ContactEntry[]): Promise<MatchedContactResult[]> {
  const results: MatchedContactResult[] = [];
  for (const c of contacts) {
    let matched: MemberProfile | null = null;
    const phoneHash = c.phone ? await hashContactIdentifier('phone', c.phone) : '';
    const emailHash = c.email ? await hashContactIdentifier('email', c.email) : '';
    for (const h of [phoneHash, emailHash]) {
      if (!h || matched) continue;
      try {
        const snap = await getDoc(doc(db, 'directoryIndex', h));
        if (snap.exists()) {
          const d = snap.data();
          matched = {
            id: String(d.uid),
            companyId: '',
            fullName: String(d.displayName || c.name),
            loginId: c.email || c.phone,
            phone: c.phone || undefined,
            role: 'Member',
            position: 'Sage Connect User',
            initials: String(d.initials || computeInitials(c.name)),
            color: String(d.color || '#3b82f6'),
            createdAt: new Date().toISOString(),
          };
        }
      } catch {
        // Ignore individual lookup miss
      }
    }
    results.push({ contact: c, matchedMember: matched });
  }
  return results;
}

export async function saveMyContactInFirestore(
  uid: string,
  entry: ContactEntry
): Promise<ContactEntry> {
  const safeId = (entry.id || `ct_${Date.now()}`)
    .replace(/[^a-zA-Z0-9_\-]/g, '_')
    .slice(0, 128) || `ct_${Date.now()}`;
  const cleanName = (entry.name || 'Contact').trim().slice(0, 80) || 'Contact';
  const cleanPhone = (entry.phone || '').trim().slice(0, 40);
  const cleanEmail = entry.email?.trim().slice(0, 160) || undefined;
  const cleanMatchedUid = entry.matchedUid?.trim().slice(0, 128) || undefined;

  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) {
    return { ...entry, id: safeId, name: cleanName, phone: cleanPhone, email: cleanEmail, matchedUid: cleanMatchedUid };
  }

  const ref = doc(db, 'users', uid, 'contacts', safeId);
  const existing = await getDoc(ref).catch(() => null);
  if (existing?.exists()) {
    await updateDoc(
      ref,
      cleanUndefined({
        name: cleanName,
        phone: cleanPhone,
        email: cleanEmail,
        matchedUid: cleanMatchedUid,
        updatedAt: serverTimestamp(),
      })
    );
  } else {
    await setDoc(
      ref,
      cleanUndefined({
        id: safeId,
        uid,
        name: cleanName,
        phone: cleanPhone,
        email: cleanEmail,
        matchedUid: cleanMatchedUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  }
  return {
    id: safeId,
    name: cleanName,
    phone: cleanPhone,
    email: cleanEmail,
    matchedUid: cleanMatchedUid,
  };
}

export async function deleteMyContactInFirestore(uid: string, contactId: string): Promise<void> {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) return;
  const safeId = contactId.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128);
  if (!safeId) return;
  await deleteDoc(doc(db, 'users', uid, 'contacts', safeId)).catch(() => undefined);
}

// ---------- STRICT 2-PARTY PRIVATE DIRECT MESSAGING ----------

const knownDmThreadIds = new Set<string>();

export function subscribeDirectThread(
  myUid: string,
  peerUid: string,
  onMessages: (msgs: DirectMessage[]) => void,
  onPeerTyping: (isTyping: boolean) => void,
  onError: (errMsg: string) => void
): () => void {
  const threadId = buildDmThreadId(myUid, peerUid);
  const msgsQ = query(
    collection(db, 'dmThreads', threadId, 'messages'),
    orderBy('createdAt', 'asc'),
    limit(150)
  );
  const unsubMsgs = onSnapshot(
    msgsQ,
    (snap) => {
      if (snap.docs.length > 0) {
        knownDmThreadIds.add(threadId);
      }
      const list: DirectMessage[] = snap.docs.map((d) => {
        const m = d.data();
        return {
          id: d.id,
          companyId: '',
          threadId,
          fromMemberId: String(m.senderUid || ''),
          toMemberId: String(m.recipientUid || ''),
          fromName: m.fromName ? String(m.fromName) : undefined,
          text: String(m.text || ''),
          sticker: m.sticker ? String(m.sticker) : undefined,
          attachment: m.attachment as MessageAttachment | undefined,
          replyToId: m.replyToId ? String(m.replyToId) : undefined,
          replyPreview: m.replyPreview ? String(m.replyPreview) : undefined,
          threadParentId: m.threadParentId ? String(m.threadParentId) : undefined,
          forwardedFrom: m.forwardedFrom ? String(m.forwardedFrom) : undefined,
          reactions: (m.reactions as Record<string, string[]>) || {},
          pinned: Boolean(m.pinned),
          editedAt: m.editedAt ? String(m.editedAt) : undefined,
          deleted: Boolean(m.deleted),
          readBy: Array.isArray(m.readBy) ? m.readBy : [],
          deliveredTo: Array.isArray(m.deliveredTo) ? m.deliveredTo : [],
          createdAt:
            typeof m.createdAt?.toDate === 'function'
              ? m.createdAt.toDate().toISOString()
              : new Date().toISOString(),
        };
      });
      onMessages(list);
    },
    (err) => {
      onError(err instanceof Error ? err.message : 'Unable to read private thread.');
    }
  );

  const typingRef = doc(db, 'dmThreads', threadId, 'typing', peerUid);
  const unsubTyping = onSnapshot(
    typingRef,
    (snap) => {
      if (!snap.exists()) {
        onPeerTyping(false);
        return;
      }
      const data = snap.data();
      onPeerTyping(Boolean(data.active));
    },
    () => onPeerTyping(false)
  );

  return () => {
    unsubMsgs();
    unsubTyping();
  };
}

export async function ensureDirectThread(myUid: string, peerUid: string, preview: string) {
  if (!myUid || !peerUid || myUid === peerUid) {
    throw new Error('Choose another person to message.');
  }
  const threadId = buildDmThreadId(myUid, peerUid);
  const threadRef = doc(db, 'dmThreads', threadId);
  if (knownDmThreadIds.has(threadId)) {
    await updateDoc(threadRef, {
      lastMessagePreview: preview.slice(0, 180),
      updatedAt: serverTimestamp(),
    }).catch(async () => {
      const sorted = [myUid, peerUid].sort();
      await setDoc(threadRef, {
        id: threadId,
        participantA: sorted[0],
        participantB: sorted[1],
        participants: sorted,
        lastMessagePreview: preview.slice(0, 180),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
    return threadId;
  }

  const existing = await getDoc(threadRef).catch(() => null);
  const sorted = [myUid, peerUid].sort();
  if (!existing || !existing.exists()) {
    await setDoc(threadRef, {
      id: threadId,
      participantA: sorted[0],
      participantB: sorted[1],
      participants: sorted,
      lastMessagePreview: preview.slice(0, 180),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    await updateDoc(threadRef, {
      lastMessagePreview: preview.slice(0, 180),
      updatedAt: serverTimestamp(),
    });
  }
  knownDmThreadIds.add(threadId);
  return threadId;
}

export async function sendPrivateDirectMessage(
  myUid: string,
  myName: string,
  peerUid: string,
  payload: {
    text: string;
    sticker?: string;
    attachment?: MessageAttachment;
    replyToId?: string;
    replyPreview?: string;
    threadParentId?: string;
    forwardedFrom?: string;
  }
) {
  if (!myUid || !peerUid || myUid === peerUid) {
    throw new Error('Cannot send a direct message to yourself.');
  }
  const safeText = (payload.text || '').slice(0, 3900);
  const preview = safeText || payload.sticker || payload.attachment?.name || 'Attachment';
  const threadId = buildDmThreadId(myUid, peerUid);
  const msgId = `msg_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const msgDoc = cleanUndefined({
    id: msgId,
    senderUid: myUid,
    recipientUid: peerUid,
    fromName: (myName || 'Member').slice(0, 80),
    text: safeText,
    sticker: payload.sticker,
    attachment: payload.attachment,
    replyToId: payload.replyToId,
    replyPreview: payload.replyPreview,
    threadParentId: payload.threadParentId,
    forwardedFrom: payload.forwardedFrom,
    reactions: {},
    pinned: false,
    deleted: false,
    readBy: [myUid],
    deliveredTo: [myUid, peerUid],
    createdAt: serverTimestamp(),
  });

  if (knownDmThreadIds.has(threadId)) {
    // Thread already exists: write message and thread metadata simultaneously for minimum latency
    await Promise.all([
      setDoc(doc(db, 'dmThreads', threadId, 'messages', msgId), msgDoc),
      updateDoc(doc(db, 'dmThreads', threadId), {
        lastMessagePreview: preview.slice(0, 180),
        updatedAt: serverTimestamp(),
      }).catch(() => undefined),
    ]);
    return;
  }

  await ensureDirectThread(myUid, peerUid, preview);
  await setDoc(doc(db, 'dmThreads', threadId, 'messages', msgId), msgDoc);
}

export async function setDmTyping(myUid: string, peerUid: string, active: boolean) {
  const threadId = buildDmThreadId(myUid, peerUid);
  try {
    await setDoc(doc(db, 'dmThreads', threadId, 'typing', myUid), {
      active,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Ignore when thread not yet initialized
  }
}

export async function listMyDirectThreads(
  myUid: string
): Promise<{ peer: MemberProfile; lastMessagePreview: string; updatedAt: string }[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'dmThreads'), where('participants', 'array-contains', myUid), limit(40))
    );
    const items = await Promise.all(
      snap.docs.map(async (d) => {
        knownDmThreadIds.add(d.id);
        const data = d.data();
        const participants = Array.isArray(data.participants) ? (data.participants as string[]) : [];
        const peerUid = participants.find((p) => p !== myUid) || '';
        if (!peerUid) return null;
        const userSnap = await getDoc(doc(db, 'users', peerUid)).catch(() => null);
        const u = userSnap?.exists() ? userSnap.data() : {};
        const displayName = String(u?.displayName || 'Sage Connect Member');
        return {
          peer: {
            id: peerUid,
            companyId: String(u?.activeOrgId || ''),
            fullName: displayName,
            loginId: peerUid,
            bio: String(u?.bio || ''),
            role: 'Member' as OrgRole,
            position: 'Direct Connection',
            presence: (u?.presence as PresenceStatus) || 'online',
            initials: String(u?.initials || computeInitials(displayName)),
            color: String(u?.color || pickColor(peerUid)),
            createdAt: new Date().toISOString(),
          },
          lastMessagePreview: String(data.lastMessagePreview || ''),
          updatedAt:
            typeof data.updatedAt?.toDate === 'function'
              ? data.updatedAt.toDate().toISOString()
              : new Date().toISOString(),
        };
      })
    );
    return items
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch {
    return [];
  }
}

export function subscribeMyDirectThreadUpdates(
  myUid: string,
  onUpdate: (
    threads: { threadId: string; peerUid: string; lastMessagePreview: string; updatedAtMs: number }[]
  ) => void
): () => void {
  const q = query(
    collection(db, 'dmThreads'),
    where('participants', 'array-contains', myUid),
    limit(25)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => {
        knownDmThreadIds.add(d.id);
        const data = d.data();
        const participants = Array.isArray(data.participants) ? (data.participants as string[]) : [];
        const peerUid = participants.find((p) => p !== myUid) || '';
        const updatedAtMs =
          typeof data.updatedAt?.toMillis === 'function' ? data.updatedAt.toMillis() : Date.now();
        return {
          threadId: d.id,
          peerUid,
          lastMessagePreview: String(data.lastMessagePreview || ''),
          updatedAtMs,
        };
      });
      onUpdate(list.filter((item) => item.peerUid));
    },
    () => undefined
  );
}

export async function updateDirectMessageFields(
  myUid: string,
  peerUid: string,
  messageId: string,
  patch: Partial<DirectMessage>
) {
  const threadId = buildDmThreadId(myUid, peerUid);
  await updateDoc(doc(db, 'dmThreads', threadId, 'messages', messageId), cleanUndefined(patch as Record<string, unknown>));
}

export async function deleteDirectMessageInFirestore(
  myUid: string,
  peerUid: string,
  messageId: string
): Promise<void> {
  if (!myUid || !peerUid || !messageId || messageId.startsWith('opt_')) return;
  const threadId = buildDmThreadId(myUid, peerUid);
  await deleteDoc(doc(db, 'dmThreads', threadId, 'messages', messageId));
}

// ---------- TEAMS: DEPARTMENTS, GROUPS, ANNOUNCEMENTS ----------

export async function createDepartmentInFirestore(
  user: User,
  orgId: string,
  input: { name: string; description?: string; leadUid?: string }
): Promise<DepartmentItem> {
  const id = `dept_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
  await setDoc(doc(db, 'orgs', orgId, 'departments', id), {
    id,
    orgId,
    name: input.name.trim(),
    description: (input.description || '').trim(),
    leadUid: input.leadUid || '',
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return {
    id,
    orgId,
    name: input.name.trim(),
    description: (input.description || '').trim(),
    leadUid: input.leadUid,
    createdBy: user.uid,
    createdAt: new Date().toISOString(),
  };
}

export async function createGroupInFirestore(
  user: User,
  orgId: string,
  displayName: string,
  input: {
    name: string;
    topic: string;
    visibility: 'public' | 'private';
    canPost: 'all' | 'admins_only';
    canInvite: 'all' | 'admins_only';
    allowMedia: boolean;
  }
): Promise<GroupItem> {
  const groupId = `grp_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const batch = writeBatch(db);
  batch.set(doc(db, 'orgs', orgId, 'groups', groupId), {
    id: groupId,
    orgId,
    name: input.name.trim(),
    topic: input.topic.trim(),
    visibility: input.visibility,
    canPost: input.canPost,
    canInvite: input.canInvite,
    allowMedia: input.allowMedia,
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'orgs', orgId, 'groups', groupId, 'members', user.uid), {
    uid: user.uid,
    groupId,
    role: 'admin',
    displayName,
    addedBy: user.uid,
    joinedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'users', user.uid, 'groupRefs', groupId), {
    orgId,
    groupId,
    updatedAt: serverTimestamp(),
  });
  await batch.commit();
  return {
    id: groupId,
    name: input.name.trim(),
    topic: input.topic.trim(),
    visibility: input.visibility,
    canPost: input.canPost,
    canInvite: input.canInvite,
    allowMedia: input.allowMedia,
    adminIds: [user.uid],
    memberIds: [user.uid],
    posts: [],
  };
}

export async function addMemberToGroupInFirestore(
  actorUid: string,
  orgId: string,
  groupId: string,
  targetUid: string,
  targetName: string,
  role: 'admin' | 'member'
) {
  const memberRef = doc(db, 'orgs', orgId, 'groups', groupId, 'members', targetUid);
  const existing = await getDoc(memberRef).catch(() => null);
  if (existing?.exists()) {
    await updateDoc(memberRef, {
      role,
      displayName: targetName,
    });
    return;
  }
  const batch = writeBatch(db);
  batch.set(memberRef, {
    uid: targetUid,
    groupId,
    role,
    displayName: targetName,
    addedBy: actorUid,
    joinedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'users', targetUid, 'groupRefs', groupId), {
    orgId,
    groupId,
    updatedAt: serverTimestamp(),
  });
  await batch.commit();
}

export async function removeMemberFromGroupInFirestore(
  orgId: string,
  groupId: string,
  targetUid: string
) {
  await deleteDoc(doc(db, 'orgs', orgId, 'groups', groupId, 'members', targetUid));
  await deleteDoc(doc(db, 'users', targetUid, 'groupRefs', groupId)).catch(() => undefined);
}

export function subscribeGroupMembers(
  orgId: string,
  groupId: string,
  onMembers: (res: {
    memberIds: string[];
    adminIds: string[];
    memberList: { uid: string; displayName: string; role: 'admin' | 'member' }[];
  }) => void,
  onError?: (errMsg: string) => void
): () => void {
  const q = query(collection(db, 'orgs', orgId, 'groups', groupId, 'members'), limit(150));
  return onSnapshot(
    q,
    (snap) => {
      const memberList = snap.docs.map((d) => {
        const x = d.data();
        return {
          uid: d.id,
          displayName: String(x.displayName || 'Member'),
          role: (x.role === 'admin' ? 'admin' : 'member') as 'admin' | 'member',
        };
      });
      onMembers({
        memberIds: memberList.map((m) => m.uid),
        adminIds: memberList.filter((m) => m.role === 'admin').map((m) => m.uid),
        memberList,
      });
    },
    (err) => {
      if (onError) onError(err instanceof Error ? err.message : 'Unable to load group members.');
    }
  );
}

export function subscribeGroupPosts(
  orgId: string,
  groupId: string,
  onPosts: (posts: GroupPost[]) => void,
  onError?: (errMsg: string) => void
): () => void {
  const q = query(
    collection(db, 'orgs', orgId, 'groups', groupId, 'posts'),
    orderBy('createdAt', 'asc'),
    limit(150)
  );
  return onSnapshot(
    q,
    (snap) => {
      const posts: GroupPost[] = snap.docs.map((gp) => {
        const p = gp.data();
        return {
          id: gp.id,
          authorUid: String(p.authorUid || ''),
          author: String(p.authorName || 'Member'),
          text: String(p.text || ''),
          sticker: p.sticker ? String(p.sticker) : undefined,
          attachment: p.attachment as MessageAttachment | undefined,
          replyToId: p.replyToId ? String(p.replyToId) : undefined,
          replyPreview: p.replyPreview ? String(p.replyPreview) : undefined,
          threadParentId: p.threadParentId ? String(p.threadParentId) : undefined,
          forwardedFrom: p.forwardedFrom ? String(p.forwardedFrom) : undefined,
          reactions: (p.reactions as Record<string, string[]>) || {},
          pinned: Boolean(p.pinned),
          editedAt: p.editedAt ? String(p.editedAt) : undefined,
          deleted: Boolean(p.deleted),
          readBy: Array.isArray(p.readBy) ? p.readBy : [],
          time:
            typeof p.createdAt?.toDate === 'function'
              ? p.createdAt.toDate().toISOString()
              : new Date().toISOString(),
        };
      });
      onPosts(posts);
    },
    (err) => {
      if (onError) onError(err instanceof Error ? err.message : 'Unable to stream group messages.');
    }
  );
}

export async function updateGroupPermissionsInFirestore(
  orgId: string,
  groupId: string,
  patch: { visibility?: 'public' | 'private'; canPost?: 'all' | 'admins_only'; canInvite?: 'all' | 'admins_only'; allowMedia?: boolean }
) {
  await updateDoc(doc(db, 'orgs', orgId, 'groups', groupId), {
    ...patch,
    updatedAt: serverTimestamp(),
  });
}

export async function postToGroupInFirestore(
  user: User,
  orgId: string,
  groupId: string,
  authorName: string,
  payload: Omit<GroupPost, 'id' | 'author' | 'authorUid' | 'time'>
): Promise<GroupPost> {
  const postId = `post_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  await setDoc(
    doc(db, 'orgs', orgId, 'groups', groupId, 'posts', postId),
    cleanUndefined({
      id: postId,
      authorUid: user.uid,
      authorName,
      text: payload.text,
      sticker: payload.sticker,
      attachment: payload.attachment,
      replyToId: payload.replyToId,
      replyPreview: payload.replyPreview,
      threadParentId: payload.threadParentId,
      forwardedFrom: payload.forwardedFrom,
      reactions: {},
      pinned: false,
      deleted: false,
      readBy: [user.uid],
      createdAt: serverTimestamp(),
    })
  );
  return {
    id: postId,
    authorUid: user.uid,
    author: authorName,
    ...payload,
    reactions: {},
    pinned: false,
    deleted: false,
    readBy: [user.uid],
    time: new Date().toISOString(),
  };
}

export async function updateGroupPostInFirestore(
  orgId: string,
  groupId: string,
  postId: string,
  patch: Partial<GroupPost>
) {
  await updateDoc(
    doc(db, 'orgs', orgId, 'groups', groupId, 'posts', postId),
    cleanUndefined(patch as Record<string, unknown>)
  );
}

export async function deleteGroupPostInFirestore(
  orgId: string,
  groupId: string,
  postId: string
): Promise<void> {
  if (!orgId || !groupId || !postId) return;
  await deleteDoc(doc(db, 'orgs', orgId, 'groups', groupId, 'posts', postId));
}

export async function createAnnouncementInFirestore(
  user: User,
  orgId: string,
  authorName: string,
  input: { title: string; message: string; audience: string; pinned: boolean }
): Promise<AnnouncementItem> {
  const id = `ann_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
  await setDoc(doc(db, 'orgs', orgId, 'announcements', id), {
    id,
    orgId,
    title: input.title.trim(),
    message: input.message.trim(),
    audience: input.audience || 'all',
    pinned: input.pinned,
    authorUid: user.uid,
    authorName,
    createdAt: serverTimestamp(),
  });
  return {
    id,
    title: input.title.trim(),
    message: input.message.trim(),
    audience: input.audience || 'all',
    pinned: input.pinned,
    author: authorName,
    createdAt: new Date().toISOString(),
  };
}

// ---------- TASKS, PROJECT BOARDS & CALENDAR ----------

export async function createBoardInFirestore(
  user: User,
  orgId: string,
  input: { name: string; description?: string; departmentId?: string }
): Promise<ProjectBoardItem> {
  const id = `board_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
  await setDoc(doc(db, 'orgs', orgId, 'boards', id), {
    id,
    orgId,
    name: input.name.trim(),
    description: (input.description || '').trim(),
    departmentId: input.departmentId || '',
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return {
    id,
    orgId,
    name: input.name.trim(),
    description: (input.description || '').trim(),
    departmentId: input.departmentId,
    createdBy: user.uid,
    createdAt: new Date().toISOString(),
  };
}

export async function createTaskInFirestore(
  user: User,
  orgId: string,
  input: Omit<TaskItem, 'id'>
): Promise<TaskItem> {
  const id = `task_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
  await setDoc(doc(db, 'orgs', orgId, 'tasks', id), {
    id,
    orgId,
    boardId: input.boardId || '',
    column: input.column || 'todo',
    title: input.title.trim(),
    description: (input.description || '').trim(),
    priority: input.priority,
    assigneeUid: input.assigneeUid || '',
    assigneeName: input.assigneeName || 'Unassigned',
    dueDate: input.due || '',
    reminderMinutes: input.reminderMinutes ?? 60,
    progress: input.progress ?? (input.done ? 100 : 0),
    done: Boolean(input.done),
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return { id, ...input };
}

export async function updateTaskInFirestore(
  orgId: string,
  taskId: string,
  patch: Partial<TaskItem>
) {
  const mapped: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.column !== undefined) mapped.column = patch.column;
  if (patch.progress !== undefined) mapped.progress = patch.progress;
  if (patch.done !== undefined) mapped.done = patch.done;
  if (patch.priority !== undefined) mapped.priority = patch.priority;
  if (patch.due !== undefined) mapped.dueDate = patch.due;
  if (patch.assigneeUid !== undefined) mapped.assigneeUid = patch.assigneeUid;
  if (patch.assigneeName !== undefined) mapped.assigneeName = patch.assigneeName;
  if (patch.title !== undefined) mapped.title = patch.title;
  if (patch.reminderMinutes !== undefined) mapped.reminderMinutes = patch.reminderMinutes;
  await updateDoc(doc(db, 'orgs', orgId, 'tasks', taskId), mapped);
}

export async function deleteTaskInFirestore(orgId: string, taskId: string) {
  await deleteDoc(doc(db, 'orgs', orgId, 'tasks', taskId));
}

export async function createEventInFirestore(
  user: User,
  orgId: string,
  input: Omit<EventItem, 'id'>
): Promise<EventItem> {
  const id = `evt_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
  await setDoc(doc(db, 'orgs', orgId, 'events', id), {
    id,
    orgId,
    title: input.title.trim(),
    date: input.date,
    startTime: input.startTime || '09:00',
    location: (input.location || '').trim(),
    category: input.category || 'meeting',
    reminderMinutes: input.reminderMinutes ?? 30,
    rsvpMemberIds: input.rsvpMemberIds || [user.uid],
    createdBy: user.uid,
    createdAt: serverTimestamp(),
  });
  return { id, ...input };
}

export async function updateEventRsvpInFirestore(orgId: string, eventId: string, rsvpMemberIds: string[]) {
  await updateDoc(doc(db, 'orgs', orgId, 'events', eventId), { rsvpMemberIds });
}

export async function fileMessageReportInFirestore(
  user: User,
  orgId: string,
  report: Omit<MessageReportItem, 'id' | 'orgId' | 'reporterId' | 'status' | 'createdAt'>
): Promise<MessageReportItem> {
  const id = `rep_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
  await setDoc(doc(db, 'orgs', orgId, 'reports', id), {
    id,
    orgId,
    ...report,
    reporterId: user.uid,
    status: 'open',
    createdAt: serverTimestamp(),
  });
  return {
    id,
    orgId,
    ...report,
    reporterId: user.uid,
    status: 'open',
    createdAt: new Date().toISOString(),
  };
}

export async function resolveReportInFirestore(orgId: string, reportId: string) {
  await updateDoc(doc(db, 'orgs', orgId, 'reports', reportId), { status: 'resolved' });
}

// ---------- WEBRTC 1-TO-1 VIDEO & VOICE CALL SIGNALING ----------

export async function createCallSession(
  caller: MemberProfile,
  callee: MemberProfile,
  mode: CallMode,
  offer: RTCSessionDescriptionInit
): Promise<string> {
  if (!caller.id || !callee.id || caller.id === callee.id) {
    throw new Error('Select another person to call.');
  }
  const callId = `call_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
  await setDoc(doc(db, 'calls', callId), {
    id: callId,
    callerUid: caller.id,
    callerName: caller.fullName.slice(0, 80),
    callerInitials: caller.initials.slice(0, 4),
    callerColor: caller.color.slice(0, 24),
    calleeUid: callee.id,
    calleeName: callee.fullName.slice(0, 80),
    participants: [caller.id, callee.id],
    mode,
    status: 'ringing',
    offer: { type: offer.type, sdp: offer.sdp || '' },
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return callId;
}

export async function answerCallSession(callId: string, answer: RTCSessionDescriptionInit, markActive = true) {
  const payload: Record<string, unknown> = {
    answer: { type: answer.type, sdp: answer.sdp || '' },
    updatedAt: serverTimestamp(),
  };
  if (markActive) {
    payload.status = 'active';
  }
  await updateDoc(doc(db, 'calls', callId), payload);
}

export async function updateCallStatus(callId: string, status: CallStatus) {
  await updateDoc(doc(db, 'calls', callId), {
    status,
    updatedAt: serverTimestamp(),
  }).catch(() => undefined);
}

export async function deleteCallSessionInFirestore(callId: string): Promise<void> {
  if (!callId) return;
  await deleteDoc(doc(db, 'calls', callId));
}

export async function updateCallOffer(callId: string, offer: RTCSessionDescriptionInit) {
  await updateDoc(doc(db, 'calls', callId), {
    offer: { type: offer.type, sdp: offer.sdp || '' },
    updatedAt: serverTimestamp(),
  }).catch(() => undefined);
}

export async function fetchUserPresenceStatus(uid: string): Promise<{
  presence: PresenceStatus;
  displayName: string;
  initials: string;
  color: string;
  updatedAtMs: number;
}> {
  const snap = await getDoc(doc(db, 'users', uid));
  if (!snap.exists()) {
    return {
      presence: 'offline',
      displayName: 'Member',
      initials: 'SC',
      color: '#3b82f6',
      updatedAtMs: 0,
    };
  }
  const d = snap.data();
  const updatedAtMs =
    typeof d.updatedAt?.toDate === 'function' ? d.updatedAt.toDate().getTime() : 0;
  const rawPresence = (d.presence as PresenceStatus) || 'offline';
  // If user has been offline or their last heartbeat was > 15 mins ago with no active update
  const isStale = updatedAtMs > 0 && Date.now() - updatedAtMs > 15 * 60 * 1000;
  const presence: PresenceStatus = rawPresence === 'offline' || isStale ? 'offline' : rawPresence;
  return {
    presence,
    displayName: String(d.displayName || 'Member'),
    initials: String(d.initials || 'SC'),
    color: String(d.color || '#3b82f6'),
    updatedAtMs,
  };
}

export async function updateMyPresenceHeartbeat(
  uid: string,
  orgId: string | undefined,
  presence: PresenceStatus
): Promise<void> {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) return;
  await updateDoc(doc(db, 'users', uid), {
    presence,
    updatedAt: serverTimestamp(),
  }).catch(() => undefined);
  if (orgId && orgId !== 'guest_local_workspace') {
    await updateDoc(doc(db, 'orgs', orgId, 'members', uid), {
      presence,
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);
  }
}

export async function addCallIceCandidate(
  callId: string,
  side: 'caller' | 'callee',
  candidate: RTCIceCandidateInit
) {
  if (!candidate.candidate) return;
  const candId = `c_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const sub = side === 'caller' ? 'callerCandidates' : 'calleeCandidates';
  const payload = {
    candidate: candidate.candidate.slice(0, 2000),
    sdpMid: candidate.sdpMid ?? null,
    sdpMLineIndex: candidate.sdpMLineIndex ?? null,
  };
  const ref = doc(db, 'calls', callId, sub, candId);
  try {
    await setDoc(ref, payload);
  } catch (err) {
    await new Promise((resolve) => setTimeout(resolve, 800));
    await setDoc(ref, payload).catch((retryErr) => {
      console.warn('ICE candidate write failed after retry:', retryErr || err);
    });
  }
}

function mapCallDoc(id: string, d: Record<string, unknown>): CallSession {
  return {
    id,
    callerUid: String(d.callerUid || ''),
    callerName: String(d.callerName || 'Sage Connect Member'),
    callerInitials: String(d.callerInitials || 'SC'),
    callerColor: String(d.callerColor || '#3b82f6'),
    calleeUid: String(d.calleeUid || ''),
    calleeName: String(d.calleeName || 'Member'),
    participants: Array.isArray(d.participants) ? (d.participants as string[]) : [],
    mode: d.mode === 'audio' ? 'audio' : 'video',
    status: (d.status as CallStatus) || 'ringing',
    offer: d.offer as { type: RTCSdpType; sdp: string } | undefined,
    answer: d.answer as { type: RTCSdpType; sdp: string } | undefined,
    wasAnswered: Boolean(d.answer),
    createdAt:
      typeof (d.createdAt as { toDate?: () => Date })?.toDate === 'function'
        ? (d.createdAt as { toDate: () => Date }).toDate().toISOString()
        : new Date().toISOString(),
    updatedAt:
      typeof (d.updatedAt as { toDate?: () => Date })?.toDate === 'function'
        ? (d.updatedAt as { toDate: () => Date }).toDate().toISOString()
        : undefined,
  };
}

export function subscribeCallHistory(
  myUid: string,
  onCalls: (calls: CallSession[]) => void,
  onError?: (err: string) => void
): () => void {
  const q = query(
    collection(db, 'calls'),
    where('participants', 'array-contains', myUid),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => mapCallDoc(d.id, d.data()))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onCalls(list);
    },
    (err) => {
      if (onError) onError(err instanceof Error ? err.message : 'Unable to load call history.');
    }
  );
}

export function subscribeCallSession(
  callId: string,
  onUpdate: (call: CallSession | null) => void,
  onError?: (err: string) => void
): () => void {
  return onSnapshot(
    doc(db, 'calls', callId),
    (snap) => {
      if (!snap.exists()) {
        onUpdate(null);
        return;
      }
      onUpdate(mapCallDoc(snap.id, snap.data()));
    },
    (err) => {
      if (onError) onError(err instanceof Error ? err.message : 'Call connection error.');
    }
  );
}

export function subscribeCallCandidates(
  callId: string,
  remoteSide: 'caller' | 'callee',
  onCandidate: (cand: RTCIceCandidateInit) => void
): () => void {
  const sub = remoteSide === 'caller' ? 'callerCandidates' : 'calleeCandidates';
  const seen = new Set<string>();
  return onSnapshot(
    query(collection(db, 'calls', callId, sub), limit(120)),
    (snap) => {
      snap.docChanges().forEach((change) => {
        if (change.type !== 'added' || seen.has(change.doc.id)) return;
        seen.add(change.doc.id);
        const data = change.doc.data();
        if (typeof data.candidate === 'string') {
          onCandidate({
            candidate: data.candidate,
            sdpMid: (data.sdpMid as string | null) ?? undefined,
            sdpMLineIndex: (data.sdpMLineIndex as number | null) ?? undefined,
          });
        }
      });
    },
    (err) => {
      console.warn('ICE candidate subscribe error:', err);
    }
  );
}

export function subscribeIncomingCalls(
  myUid: string,
  onIncoming: (calls: CallSession[]) => void
): () => void {
  const q = query(
    collection(db, 'calls'),
    where('participants', 'array-contains', myUid),
    limit(20)
  );
  return onSnapshot(
    q,
    (snap) => {
      const now = Date.now();
      const ringing = snap.docs
        .map((d) => mapCallDoc(d.id, d.data()))
        .filter((c) => {
          if (c.calleeUid !== myUid || c.status !== 'ringing') return false;
          const ageMs = now - new Date(c.createdAt).getTime();
          // Allow slight negative skew from client/server clocks and expire after 2 minutes
          return Number.isNaN(ageMs) || (ageMs > -60_000 && ageMs < 120_000);
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onIncoming(ringing);
    },
    () => onIncoming([])
  );
}

export async function upsertMyLiveLocation(
  user: User,
  payload: {
    displayName: string;
    initials: string;
    color: string;
    orgId?: string;
    lat: number;
    lng: number;
    accuracy?: number;
  }
): Promise<void> {
  if (!user?.uid) return;
  const cleanName = (payload.displayName || 'Member').trim().slice(0, 80) || 'Member';
  const docData = cleanUndefined({
    uid: user.uid,
    displayName: cleanName,
    initials: (payload.initials || computeInitials(cleanName)).slice(0, 4),
    color: (payload.color || '#3b82f6').slice(0, 24),
    orgId: payload.orgId && payload.orgId !== 'guest_local_workspace' ? payload.orgId.slice(0, 128) : '',
    lat: payload.lat,
    lng: payload.lng,
    accuracy: typeof payload.accuracy === 'number' && Number.isFinite(payload.accuracy) ? Math.min(100000, Math.max(0, payload.accuracy)) : undefined,
    systemActive: true,
    updatedAt: serverTimestamp(),
  });
  await setDoc(doc(db, 'locations', user.uid), docData);
}

export async function clearMyLiveLocation(uid: string): Promise<void> {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) return;
  await deleteDoc(doc(db, 'locations', uid)).catch(() => undefined);
}

export function subscribeActiveLiveLocations(
  onUpdate: (items: LiveUserLocation[]) => void,
  onError?: (err: string) => void
): () => void {
  const q = query(
    collection(db, 'locations'),
    where('systemActive', '==', true),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: LiveUserLocation[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            uid: String(data.uid || d.id),
            displayName: String(data.displayName || 'Sage Connect Member'),
            initials: String(data.initials || 'SC'),
            color: String(data.color || '#3b82f6'),
            orgId: data.orgId ? String(data.orgId) : undefined,
            lat: Number(data.lat),
            lng: Number(data.lng),
            accuracy: typeof data.accuracy === 'number' ? data.accuracy : undefined,
            systemActive: Boolean(data.systemActive),
            updatedAt:
              typeof data.updatedAt?.toDate === 'function'
                ? data.updatedAt.toDate().toISOString()
                : new Date().toISOString(),
          };
        })
        .filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lng) && x.systemActive);
      onUpdate(list);
    },
    (err) => {
      if (onError) onError(err instanceof Error ? err.message : 'Unable to load live locations.');
    }
  );
}

export async function currentFirebaseToken(): Promise<string | null> {
  if (!auth.currentUser) return null;
  return auth.currentUser.getIdToken();
}
