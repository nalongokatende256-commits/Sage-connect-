import React, { useEffect, useMemo, useState } from 'react';
import {
  AnnouncementItem,
  CallMode,
  CompanyInfo,
  CompanyWorkspace,
  ContactEntry,
  DepartmentItem,
  GroupItem,
  isAdminOrOwnerRole,
  isModeratorOrAboveRole,
  MatchedContactResult,
  MemberProfile,
  OrgRole,
  ROLE_DESCRIPTIONS,
  UserOrgMembership,
} from '../types';
import {
  addMemberToGroupInFirestore,
  assignOrgMemberRole,
  createAnnouncementInFirestore,
  createDepartmentInFirestore,
  createGroupInFirestore,
  createOrganizationInFirestore,
  listDirectoryPeople,
  matchContactsInFirestore,
  removeMemberFromGroupInFirestore,
  removeOrgMember,
  resolveReportInFirestore,
  sendPrivateDirectMessage,
  updateGroupPermissionsInFirestore,
} from '../firestoreService';
import { auth } from '../firebase';
import { buildSmsInviteHref, parseVCardContacts } from '../storage';

interface TeamsHubProps {
  initialTab?: 'orgs' | 'departments' | 'groups' | 'announcements' | 'contacts';
  company: CompanyInfo;
  currentMember: MemberProfile;
  members: MemberProfile[];
  allOrgs: UserOrgMembership[];
  workspace: CompanyWorkspace;
  onRefresh: () => Promise<void>;
  onSwitchOrg: (orgId: string) => Promise<void>;
  onOpenPrivateChat: (peerId: string) => void;
  onOpenGroupChat: (groupId: string) => void;
  onStartCall?: (peer: MemberProfile, mode: CallMode) => void;
  onSaveContact?: (contact: ContactEntry) => void;
  onDeleteContact?: (contactId: string) => void;
  onOpenCalls?: () => void;
  updateWorkspace: (updater: (prev: CompanyWorkspace) => CompanyWorkspace) => void;
}

export default function TeamsHub({
  initialTab = 'groups',
  company,
  currentMember,
  members,
  allOrgs,
  workspace,
  onRefresh,
  onSwitchOrg,
  onOpenPrivateChat,
  onOpenGroupChat,
  onStartCall,
  onSaveContact,
  onDeleteContact,
  onOpenCalls,
  updateWorkspace,
}: TeamsHubProps) {
  const [tab, setTab] = useState<'orgs' | 'departments' | 'groups' | 'announcements' | 'contacts'>(initialTab);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // New Org
  const [newOrgName, setNewOrgName] = useState('');
  const [newOrgIndustry, setNewOrgIndustry] = useState('');
  const [newOrgPos, setNewOrgPos] = useState('Organization Owner');

  // New Department
  const [deptName, setDeptName] = useState('');
  const [deptDesc, setDeptDesc] = useState('');
  const [deptLeadUid, setDeptLeadUid] = useState('');

  // New Group
  const [groupName, setGroupName] = useState('');
  const [groupTopic, setGroupTopic] = useState('');
  const [groupVisibility, setGroupVisibility] = useState<'public' | 'private'>('public');
  const [groupCanPost, setGroupCanPost] = useState<'all' | 'admins_only'>('all');
  const [groupCanInvite, setGroupCanInvite] = useState<'all' | 'admins_only'>('all');
  const [groupAllowMedia, setGroupAllowMedia] = useState(true);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [addGroupMemberUid, setAddGroupMemberUid] = useState('');
  const [addGroupMemberRole, setAddGroupMemberRole] = useState<'member' | 'admin'>('member');

  // Announcements
  const [annTitle, setAnnTitle] = useState('');
  const [annMsg, setAnnMsg] = useState('');
  const [annAudience, setAnnAudience] = useState('all');
  const [annPinned, setAnnPinned] = useState(true);

  // Admin role & position assignment
  const [assignUid, setAssignUid] = useState('');
  const [assignName, setAssignName] = useState('');
  const [assignRole, setAssignRole] = useState<OrgRole>('Member');
  const [assignPos, setAssignPos] = useState('');
  const [assignDeptId, setAssignDeptId] = useState('');

  // Contacts & SMS Invite
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactMatches, setContactMatches] = useState<MatchedContactResult[]>([]);
  const [matchingBusy, setMatchingBusy] = useState(false);
  const [sagePeople, setSagePeople] = useState<MemberProfile[]>([]);
  const [sagePeopleLoading, setSagePeopleLoading] = useState(false);

  const canManageOrg = isAdminOrOwnerRole(currentMember.role);
  const canModerate = isModeratorOrAboveRole(currentMember.role);
  const departments: DepartmentItem[] = workspace.departments || [];
  const groups: GroupItem[] = workspace.groups || [];
  const announcements: AnnouncementItem[] = workspace.announcements || [];
  const reports = workspace.reports || [];
  const savedContacts = useMemo(
    () => (workspace.memberContacts?.[currentMember.id] || []) as ContactEntry[],
    [workspace.memberContacts, currentMember.id]
  );

  useEffect(() => {
    if (tab !== 'contacts') return;
    let active = true;
    setSagePeopleLoading(true);
    listDirectoryPeople(currentMember.id)
      .then((list) => {
        if (active) setSagePeople(list);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setSagePeopleLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tab, currentMember.id]);

  useEffect(() => {
    if (tab !== 'contacts' || savedContacts.length === 0) {
      if (savedContacts.length === 0) setContactMatches([]);
      return;
    }
    let active = true;
    setMatchingBusy(true);
    matchContactsInFirestore(savedContacts)
      .then((matches) => {
        if (active) setContactMatches(matches);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setMatchingBusy(false);
      });
    return () => {
      active = false;
    };
  }, [tab, savedContacts]);

  const runContactSync = async (contacts: ContactEntry[]) => {
    setMatchingBusy(true);
    try {
      const matches = await matchContactsInFirestore(contacts);
      setContactMatches(matches);
    } finally {
      setMatchingBusy(false);
    }
  };

  const persistContact = (entry: ContactEntry) => {
    if (onSaveContact) {
      onSaveContact(entry);
      return;
    }
    updateWorkspace((w) => ({
      ...w,
      memberContacts: { ...(w.memberContacts || {}), [currentMember.id]: [entry, ...(w.memberContacts?.[currentMember.id] || [])] },
    }));
  };

  const handleDeviceContactPicker = async () => {
    const nav = navigator as unknown as {
      contacts?: {
        select: (
          props: string[],
          opts: { multiple: boolean }
        ) => Promise<{ name?: string[]; tel?: string[]; email?: string[] }[]>;
      };
    };
    if (!nav.contacts?.select) {
      setError('Phone Contact Picker works best in mobile Chrome/Android. Use Import .vcf or add manually below.');
      return;
    }
    try {
      const picked = await nav.contacts.select(['name', 'tel', 'email'], { multiple: true });
      const mapped: ContactEntry[] = picked.map((p, idx) => ({
        id: `ct-${Date.now()}-${idx}`,
        name: p.name?.[0] || 'Contact',
        phone: p.tel?.[0] || '',
        email: p.email?.[0] || '',
      }));
      mapped.forEach((c) => persistContact(c));
      await runContactSync([...mapped, ...savedContacts]);
      setFeedback(`Added ${mapped.length} contacts and checked Sage Connect.`);
    } catch {
      // Cancelled by user
    }
  };

  const handleVcfImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseVCardContacts(text);
    parsed.forEach((c) => persistContact(c));
    await runContactSync([...parsed, ...savedContacts]);
    setFeedback(`Imported ${parsed.length} contacts.`);
  };

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contactName.trim() || (!contactPhone.trim() && !contactEmail.trim())) return;
    const next: ContactEntry = {
      id: `ct-${Date.now()}`,
      name: contactName.trim(),
      phone: contactPhone.trim(),
      email: contactEmail.trim(),
    };
    persistContact(next);
    setContactName('');
    setContactPhone('');
    setContactEmail('');
    await runContactSync([next, ...savedContacts]);
    setFeedback(`Saved ${next.name} to your Sage Contacts.`);
  };

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser || !newOrgName.trim()) return;
    setError(null);
    try {
      const created = await createOrganizationInFirestore(auth.currentUser, {
        name: newOrgName.trim(),
        industry: newOrgIndustry.trim() || 'Business',
        fullName: currentMember.fullName,
        phone: currentMember.phone,
        position: newOrgPos.trim() || 'Organization Owner',
      });
      setNewOrgName('');
      setNewOrgIndustry('');
      setFeedback(`Organization "${created.org.name}" created! Switching now...`);
      await onSwitchOrg(created.org.id);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to create organization.');
    }
  };

  const handleCreateDept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser || !deptName.trim()) return;
    setError(null);
    try {
      await createDepartmentInFirestore(auth.currentUser, company.id, {
        name: deptName.trim(),
        description: deptDesc.trim(),
        leadUid: deptLeadUid,
      });
      setDeptName('');
      setDeptDesc('');
      setFeedback('Department created!');
      await onRefresh();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Only administrators can create departments.');
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser || !groupName.trim()) return;
    setError(null);
    try {
      const created = await createGroupInFirestore(auth.currentUser, company.id, currentMember.fullName, {
        name: groupName.trim(),
        topic: groupTopic.trim(),
        visibility: groupVisibility,
        canPost: groupCanPost,
        canInvite: groupCanInvite,
        allowMedia: groupAllowMedia,
      });
      setGroupName('');
      setGroupTopic('');
      setEditingGroupId(created.id);
      setFeedback(`${groupVisibility === 'private' ? 'Private' : 'Public'} group created! Add members below or open chat.`);
      await onRefresh();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to create group.');
    }
  };

  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser || !annTitle.trim() || !annMsg.trim()) return;
    setError(null);
    try {
      await createAnnouncementInFirestore(auth.currentUser, company.id, currentMember.fullName, {
        title: annTitle.trim(),
        message: annMsg.trim(),
        audience: annAudience,
        pinned: annPinned,
      });
      setAnnTitle('');
      setAnnMsg('');
      setFeedback('Announcement published!');
      await onRefresh();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Moderators or Admins only.');
    }
  };

  const handleAssignMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser || !assignUid.trim() || !assignPos.trim()) return;
    setError(null);
    try {
      await assignOrgMemberRole(
        auth.currentUser.uid,
        company.id,
        company.name,
        company.industry,
        assignUid.trim(),
        {
          displayName: assignName.trim() || 'Member',
          role: assignRole,
          position: assignPos.trim(),
          departmentId: assignDeptId,
        }
      );
      setAssignUid('');
      setAssignName('');
      setAssignPos('');
      setFeedback('Member role & position saved!');
      await onRefresh();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Only Organization Owners or Administrators can manage roles.');
    }
  };

  return (
    <div className="space-y-3">
      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-1 bg-slate-200/80 p-1 rounded-2xl">
        {([
          { id: 'groups', label: 'Groups' },
          { id: 'departments', label: 'Departments' },
          { id: 'announcements', label: 'Announcements' },
          { id: 'contacts', label: 'Sage Contacts' },
          { id: 'orgs', label: 'Organizations' },
        ] as const).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setTab(t.id);
              setError(null);
              setFeedback(null);
            }}
            className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold cursor-pointer ${
              tab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-semibold rounded-xl px-3 py-2">
          {error}
        </div>
      )}
      {feedback && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold rounded-xl px-3 py-2">
          {feedback}
        </div>
      )}

      {/* ORGANIZATIONS & ROLES GUIDE */}
      {tab === 'orgs' && (
        <div className="space-y-3">
          <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2">
            <div className="text-xs font-extrabold text-slate-900">
              Your Organizations ({allOrgs.length || 1})
            </div>
            <p className="text-[11px] text-slate-500">
              You can belong to multiple organizations and hold a different role in each one.
            </p>
            <div className="space-y-1.5">
              {(allOrgs.length > 0
                ? allOrgs
                : [
                    {
                      orgId: company.id,
                      orgName: company.name,
                      industry: company.industry,
                      role: currentMember.role,
                      position: currentMember.position,
                    },
                  ]
              ).map((o) => (
                <button
                  key={o.orgId}
                  type="button"
                  onClick={() => onSwitchOrg(o.orgId)}
                  className={`w-full text-left px-3 py-2 rounded-xl border flex items-center justify-between cursor-pointer ${
                    o.orgId === company.id
                      ? 'bg-blue-50 border-blue-500 text-blue-950'
                      : 'bg-slate-50 border-slate-200 text-slate-800'
                  }`}
                >
                  <div>
                    <div className="text-xs font-extrabold">{o.orgName}</div>
                    <div className="text-[10px] text-slate-500">
                      {o.role} · {o.position}
                    </div>
                  </div>
                  <span className="text-[10px] font-bold text-blue-600">
                    {o.orgId === company.id ? 'Active' : 'Switch'}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <form onSubmit={handleCreateOrg} className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2">
            <div className="text-xs font-extrabold text-slate-900">Create New Organization</div>
            <input
              type="text"
              required
              value={newOrgName}
              onChange={(e) => setNewOrgName(e.target.value)}
              placeholder="Organization name"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={newOrgIndustry}
                onChange={(e) => setNewOrgIndustry(e.target.value)}
                placeholder="Industry"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={newOrgPos}
                onChange={(e) => setNewOrgPos(e.target.value)}
                placeholder="Your Position"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
            <button type="submit" className="w-full py-2 rounded-xl bg-blue-600 text-white text-xs font-bold cursor-pointer">
              Create & Switch Organization
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-1.5">
            <div className="text-xs font-extrabold text-slate-900">Roles & Permissions Guide</div>
            {ROLE_DESCRIPTIONS.map((r) => (
              <div key={r.role} className="flex items-center justify-between text-[11px] py-1 border-b border-slate-100 last:border-0">
                <span className="font-bold text-slate-800">{r.label}</span>
                <span className="text-slate-500">{r.summary}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* DEPARTMENTS */}
      {tab === 'departments' && (
        <div className="space-y-3">
          {canManageOrg && (
            <form onSubmit={handleCreateDept} className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2">
              <div className="text-xs font-extrabold text-slate-900">Create Department</div>
              <input
                type="text"
                required
                value={deptName}
                onChange={(e) => setDeptName(e.target.value)}
                placeholder="Department name (e.g. Engineering, Sales, Finance)"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={deptDesc}
                  onChange={(e) => setDeptDesc(e.target.value)}
                  placeholder="Purpose / focus"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
                <select
                  value={deptLeadUid}
                  onChange={(e) => setDeptLeadUid(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white"
                >
                  <option value="">Select Department Lead</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.fullName}
                    </option>
                  ))}
                </select>
              </div>
              <button type="submit" className="w-full py-2 rounded-xl bg-blue-600 text-white text-xs font-bold cursor-pointer">
                Add Department
              </button>
            </form>
          )}

          {departments.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 text-center text-xs text-slate-500">
              No departments created yet.
            </div>
          ) : (
            departments.map((d) => {
              const lead = members.find((m) => m.id === d.leadUid);
              const deptMembers = members.filter((m) => m.departmentId === d.id);
              return (
                <div key={d.id} className="bg-white border border-slate-200 rounded-2xl p-3 space-y-1">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-extrabold text-slate-900">{d.name}</div>
                    <span className="text-[10px] font-bold text-slate-500">{deptMembers.length} assigned</span>
                  </div>
                  {d.description && <div className="text-[11px] text-slate-600">{d.description}</div>}
                  <div className="text-[10px] text-blue-700 font-semibold">
                    Lead: {lead ? lead.fullName : 'Unassigned'}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* PUBLIC & PRIVATE GROUPS + GROUP PERMISSIONS */}
      {tab === 'groups' && (
        <div className="space-y-3">
          {currentMember.role !== 'Guest' && (
            <form onSubmit={handleCreateGroup} className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2">
              <div className="text-xs font-extrabold text-slate-900">Create Public or Private Group</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="Group name"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={groupTopic}
                  onChange={(e) => setGroupTopic(e.target.value)}
                  placeholder="Topic or channel purpose"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
              </div>
              <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                <select
                  value={groupVisibility}
                  onChange={(e) => setGroupVisibility(e.target.value as 'public' | 'private')}
                  className="rounded-lg border border-slate-200 px-2 py-1.5 bg-white font-bold"
                >
                  <option value="public">Public Group</option>
                  <option value="private">Private Group</option>
                </select>
                <select
                  value={groupCanPost}
                  onChange={(e) => setGroupCanPost(e.target.value as 'all' | 'admins_only')}
                  className="rounded-lg border border-slate-200 px-2 py-1.5 bg-white font-bold"
                >
                  <option value="all">All Can Post</option>
                  <option value="admins_only">Admins Post Only</option>
                </select>
                <select
                  value={groupCanInvite}
                  onChange={(e) => setGroupCanInvite(e.target.value as 'all' | 'admins_only')}
                  className="rounded-lg border border-slate-200 px-2 py-1.5 bg-white font-bold"
                >
                  <option value="all">All Invite</option>
                  <option value="admins_only">Admins Invite</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={groupAllowMedia}
                  onChange={(e) => setGroupAllowMedia(e.target.checked)}
                />
                Allow voice notes, images & file attachments
              </label>
              <button type="submit" className="w-full py-2 rounded-xl bg-blue-600 text-white text-xs font-bold cursor-pointer">
                Create Group
              </button>
            </form>
          )}

          {groups.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 text-center text-xs text-slate-500">
              No groups yet. Create your first Public or Private Group above!
            </div>
          ) : (
            groups.map((g) => {
              const isGroupAdmin = (g.adminIds || []).includes(currentMember.id) || canManageOrg;
              const isMemberOfGroup = g.memberIds.includes(currentMember.id);
              const canInviteHere = isGroupAdmin || (g.canInvite !== 'admins_only' && isMemberOfGroup);
              const availableTeammates = members.filter((m) => !g.memberIds.includes(m.id));
              return (
                <div key={g.id} className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5 truncate">
                        <i className={`fa-solid ${g.visibility === 'private' ? 'fa-lock text-amber-600' : 'fa-hashtag text-blue-600'}`} />
                        <span className="truncate">{g.name}</span>
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {g.visibility === 'private' ? 'Private' : 'Public'} · {g.memberIds.length} members ·{' '}
                        {g.canPost === 'admins_only' ? 'Admins Post Only' : 'Open Posting'}
                      </div>
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onOpenGroupChat(g.id)}
                        className="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[10px] font-bold cursor-pointer"
                      >
                        Open Chat
                      </button>
                      {canInviteHere && (
                        <button
                          type="button"
                          onClick={() => setEditingGroupId(editingGroupId === g.id ? null : g.id)}
                          className={`px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                            editingGroupId === g.id
                              ? 'bg-slate-900 text-white'
                              : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          }`}
                        >
                          {editingGroupId === g.id ? 'Close' : '+ Add People'}
                        </button>
                      )}
                    </div>
                  </div>

                  {editingGroupId === g.id && canInviteHere && (
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-2.5 text-[11px]">
                      <div>
                        <div className="font-bold text-slate-800 mb-1.5">
                          Add Teammates to {g.name} ({availableTeammates.length} available)
                        </div>
                        {availableTeammates.length === 0 ? (
                          <div className="text-[10px] text-slate-500">
                            All {company.name} teammates are already in this group.
                          </div>
                        ) : (
                          <div className="space-y-1 max-h-36 overflow-y-auto">
                            {availableTeammates.map((m) => (
                              <div
                                key={m.id}
                                className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-2 py-1"
                              >
                                <span className="font-bold text-slate-900 truncate">
                                  {m.fullName} <span className="font-normal text-slate-500">({m.position})</span>
                                </span>
                                <div className="flex gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await addMemberToGroupInFirestore(
                                        currentMember.id,
                                        company.id,
                                        g.id,
                                        m.id,
                                        m.fullName,
                                        'member'
                                      );
                                      await onRefresh();
                                      setFeedback(`Added ${m.fullName} to ${g.name}.`);
                                    }}
                                    className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold cursor-pointer"
                                  >
                                    + Add
                                  </button>
                                  {isGroupAdmin && (
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        await addMemberToGroupInFirestore(
                                          currentMember.id,
                                          company.id,
                                          g.id,
                                          m.id,
                                          m.fullName,
                                          'admin'
                                        );
                                        await onRefresh();
                                        setFeedback(`Added ${m.fullName} as Group Admin.`);
                                      }}
                                      className="px-2 py-0.5 rounded bg-slate-900 text-white text-[10px] font-bold cursor-pointer"
                                    >
                                      + Admin
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Quick Select Fallback for promoting/updating */}
                      {isGroupAdmin && g.memberIds.length > 0 && (
                        <div>
                          <div className="font-bold text-slate-800 mb-1">
                            Current Members ({g.memberIds.length})
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {g.memberIds.map((uid) => {
                              const m = members.find((x) => x.id === uid);
                              const isAdm = (g.adminIds || []).includes(uid);
                              return (
                                <span
                                  key={uid}
                                  className="inline-flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2 py-1 text-[10px]"
                                >
                                  <span className="font-bold text-slate-800">
                                    {m?.fullName || 'Member'}
                                    {isAdm ? ' · Admin' : ''}
                                  </span>
                                  {uid !== currentMember.id && (
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        await removeMemberFromGroupInFirestore(company.id, g.id, uid);
                                        await onRefresh();
                                      }}
                                      className="text-red-600 font-bold cursor-pointer"
                                      title="Remove from group"
                                    >
                                      ✕
                                    </button>
                                  )}
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {isGroupAdmin && (
                        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-200">
                          <button
                            type="button"
                            onClick={async () => {
                              await updateGroupPermissionsInFirestore(company.id, g.id, {
                                canPost: g.canPost === 'admins_only' ? 'all' : 'admins_only',
                              });
                              await onRefresh();
                            }}
                            className="px-2 py-1 rounded-lg bg-white border border-slate-300 font-semibold cursor-pointer"
                          >
                            Post: {g.canPost === 'admins_only' ? 'Admins Only' : 'Everyone'}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await updateGroupPermissionsInFirestore(company.id, g.id, {
                                canInvite: g.canInvite === 'admins_only' ? 'all' : 'admins_only',
                              });
                              await onRefresh();
                            }}
                            className="px-2 py-1 rounded-lg bg-white border border-slate-300 font-semibold cursor-pointer"
                          >
                            Add People: {g.canInvite === 'admins_only' ? 'Admins Only' : 'All'}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await updateGroupPermissionsInFirestore(company.id, g.id, {
                                visibility: g.visibility === 'private' ? 'public' : 'private',
                              });
                              await onRefresh();
                            }}
                            className="px-2 py-1 rounded-lg bg-white border border-slate-300 font-semibold cursor-pointer"
                          >
                            Visibility: {g.visibility === 'private' ? 'Private' : 'Public'}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await updateGroupPermissionsInFirestore(company.id, g.id, {
                                allowMedia: g.allowMedia === false,
                              });
                              await onRefresh();
                            }}
                            className="px-2 py-1 rounded-lg bg-white border border-slate-300 font-semibold cursor-pointer"
                          >
                            Media: {g.allowMedia === false ? 'Off' : 'Allowed'}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ANNOUNCEMENTS */}
      {tab === 'announcements' && (
        <div className="space-y-3">
          {canModerate && (
            <form onSubmit={handleCreateAnnouncement} className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2">
              <div className="text-xs font-extrabold text-slate-900">Publish Announcement</div>
              <input
                type="text"
                required
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                placeholder="Announcement headline"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
              <textarea
                rows={2}
                required
                value={annMsg}
                onChange={(e) => setAnnMsg(e.target.value)}
                placeholder="Write clear announcement details..."
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
              <div className="flex items-center justify-between gap-2 text-xs">
                <select
                  value={annAudience}
                  onChange={(e) => setAnnAudience(e.target.value)}
                  className="rounded-xl border border-slate-200 px-2.5 py-1.5 bg-white text-xs"
                >
                  <option value="all">All Organization</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      Dept: {d.name}
                    </option>
                  ))}
                </select>
                <label className="flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={annPinned}
                    onChange={(e) => setAnnPinned(e.target.checked)}
                  />
                  Pin to top
                </label>
              </div>
              <button type="submit" className="w-full py-2 rounded-xl bg-amber-500 text-slate-950 font-extrabold text-xs cursor-pointer">
                Post Announcement
              </button>
            </form>
          )}

          {announcements.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 text-center text-xs text-slate-500">
              No announcements yet.
            </div>
          ) : (
            announcements.map((a) => (
              <div key={a.id} className="bg-white border border-slate-200 rounded-2xl p-3 space-y-1">
                <div className="flex items-center justify-between text-xs font-extrabold text-slate-900">
                  <span>
                    {a.pinned && <i className="fa-solid fa-thumbtack text-amber-500 mr-1.5" />}
                    {a.title}
                  </span>
                  <span className="text-[10px] font-semibold text-slate-400">
                    {new Date(a.createdAt).toLocaleDateString()}
                  </span>
                </div>
                <p className="text-xs text-slate-700">{a.message}</p>
                <div className="text-[10px] text-slate-500">Posted by {a.author}</div>
              </div>
            ))
          )}
        </div>
      )}

      {/* MEMBERS, CONTACTS IN SAGE CONNECT, SMS INVITES & ROLES */}
      {tab === 'contacts' && (
        <div className="space-y-3">
          {/* Quick Banner: Call History + People on Sage Connect */}
          <div className="bg-gradient-to-r from-emerald-600 to-teal-700 text-white rounded-2xl p-3 flex items-center justify-between gap-2 shadow-sm">
            <div className="min-w-0">
              <div className="text-xs font-extrabold flex items-center gap-1.5">
                <i className="fa-solid fa-address-book text-amber-300" />
                <span>Contacts in Sage Connect</span>
              </div>
              <div className="text-[10px] opacity-90 truncate">
                {sagePeopleLoading
                  ? 'Finding everyone on Sage Connect...'
                  : `${sagePeople.length} people on Sage Connect · ${savedContacts.length} saved contacts`}
              </div>
            </div>
            {onOpenCalls && (
              <button
                type="button"
                onClick={onOpenCalls}
                className="px-3 py-1.5 rounded-xl bg-white text-emerald-900 text-[11px] font-extrabold shrink-0 cursor-pointer flex items-center gap-1.5 shadow-sm"
              >
                <i className="fa-solid fa-phone-volume" />
                <span>Call History</span>
              </button>
            )}
          </div>

          {/* Global Sage Connect Users Directory */}
          <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2">
            <div className="flex items-center justify-between">
              <div className="text-xs font-extrabold text-slate-900">
                People in Sage Connect ({sagePeople.length})
              </div>
              <span className="text-[10px] text-slate-500">Across all teams</span>
            </div>
            {sagePeopleLoading ? (
              <div className="text-[11px] text-slate-400 py-2">Loading Sage Connect directory...</div>
            ) : sagePeople.length === 0 ? (
              <div className="text-[11px] text-slate-500 py-2">
                No other users discovered yet. Invite teammates or add contacts below!
              </div>
            ) : (
              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
                {sagePeople.map((p) => {
                  const alreadySaved = savedContacts.some(
                    (c) => c.matchedUid === p.id || c.id === `ct_${p.id}`
                  );
                  return (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-2 py-1.5 border-b border-slate-100 last:border-0"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <div
                          className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-extrabold shrink-0"
                          style={{ background: p.color || '#3b82f6' }}
                        >
                          {p.initials}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 truncate">{p.fullName}</div>
                          <div className="text-[10px] text-slate-500 truncate">
                            {p.presence || 'online'} · {p.position}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onOpenPrivateChat(p.id)}
                          className="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[10px] font-bold cursor-pointer"
                        >
                          Chat
                        </button>
                        {onStartCall && (
                          <>
                            <button
                              type="button"
                              onClick={() => onStartCall(p, 'audio')}
                              className="w-7 h-7 rounded-lg bg-sky-600 text-white text-[10px] flex items-center justify-center cursor-pointer"
                              title="Voice Call"
                            >
                              <i className="fa-solid fa-phone" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onStartCall(p, 'video')}
                              className="w-7 h-7 rounded-lg bg-emerald-600 text-white text-[10px] flex items-center justify-center cursor-pointer"
                              title="Video Call"
                            >
                              <i className="fa-solid fa-video" />
                            </button>
                          </>
                        )}
                        {!alreadySaved && (
                          <button
                            type="button"
                            onClick={() => {
                              persistContact({
                                id: `ct_${p.id}`,
                                name: p.fullName,
                                phone: p.phone || '',
                                email: p.loginId?.includes('@') ? p.loginId : undefined,
                                matchedUid: p.id,
                              });
                              setFeedback(`Saved ${p.fullName} to your Sage Contacts!`);
                            }}
                            className="px-2 py-1 rounded-lg bg-amber-100 text-amber-900 text-[10px] font-extrabold cursor-pointer"
                          >
                            + Save
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Team Directory & Direct Chat */}
          <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2">
            <div className="text-xs font-extrabold text-slate-900">
              {company.name} Team ({members.length})
            </div>
            {members.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between gap-2 py-2 border-b border-slate-100 last:border-0"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <div
                    className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-extrabold shrink-0"
                    style={{ background: m.color }}
                  >
                    {m.initials}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 truncate">{m.fullName}</div>
                    <div className="text-[10px] text-slate-500 truncate">
                      {m.role} · {m.position}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {m.id !== currentMember.id && (
                    <>
                      <button
                        type="button"
                        onClick={() => onOpenPrivateChat(m.id)}
                        className="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[10px] font-bold cursor-pointer"
                      >
                        Private Chat
                      </button>
                      {onStartCall && (
                        <button
                          type="button"
                          onClick={() => onStartCall(m, 'video')}
                          aria-label={`Video call ${m.fullName}`}
                          className="px-2 py-1 rounded-lg bg-emerald-600 text-white text-[10px] font-bold cursor-pointer"
                          title="Video Call"
                        >
                          <i className="fa-solid fa-video" />
                        </button>
                      )}
                    </>
                  )}
                  {canManageOrg && m.role !== 'Organization owner' && m.role !== 'Founder' && m.id !== currentMember.id && (
                    <button
                      type="button"
                      onClick={async () => {
                        await removeOrgMember(company.id, m.id);
                        await onRefresh();
                      }}
                      className="px-2 py-1 rounded-lg bg-red-50 text-red-600 text-[10px] font-bold cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Admin / Owner Assign Member Role & Position */}
          {canManageOrg && (
            <form onSubmit={handleAssignMember} className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2">
              <div className="text-xs font-extrabold text-slate-900">Assign Role, Position & Department</div>
              <p className="text-[10px] text-slate-500">
                Select an existing member or enter a teammate UID to assign their role, position, and department.
              </p>
              <select
                value={assignUid}
                onChange={(e) => {
                  const chosen = members.find((x) => x.id === e.target.value);
                  setAssignUid(e.target.value);
                  if (chosen) {
                    setAssignName(chosen.fullName);
                    setAssignRole(chosen.role);
                    setAssignPos(chosen.position);
                    setAssignDeptId(chosen.departmentId || '');
                  }
                }}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white"
              >
                <option value="">Choose existing teammate (or paste UID below)</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.fullName} ({m.role})
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  value={assignUid}
                  onChange={(e) => setAssignUid(e.target.value)}
                  placeholder="Member UID"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={assignName}
                  onChange={(e) => setAssignName(e.target.value)}
                  placeholder="Display Name"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select
                  value={assignRole}
                  onChange={(e) => setAssignRole(e.target.value as OrgRole)}
                  className="rounded-xl border border-slate-200 px-2.5 py-2 text-xs bg-white font-bold"
                >
                  {ROLE_DESCRIPTIONS.map((r) => (
                    <option key={r.role} value={r.role}>
                      {r.label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  value={assignPos}
                  onChange={(e) => setAssignPos(e.target.value)}
                  placeholder="Position (e.g. Ops Lead)"
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
                <select
                  value={assignDeptId}
                  onChange={(e) => setAssignDeptId(e.target.value)}
                  className="rounded-xl border border-slate-200 px-2.5 py-2 text-xs bg-white"
                >
                  <option value="">No Department</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <button type="submit" className="w-full py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer">
                Save Role & Position
              </button>
            </form>
          )}

          {/* Contacts Check & SMS Messenger Invite */}
          <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-extrabold text-slate-900">Contacts (Find on App / Invite by SMS)</div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={handleDeviceContactPicker}
                  className="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[10px] font-bold cursor-pointer"
                >
                  Pick Contacts
                </button>
                <label className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 text-[10px] font-bold cursor-pointer">
                  Import .vcf
                  <input type="file" accept=".vcf,text/vcard" className="hidden" onChange={handleVcfImport} />
                </label>
              </div>
            </div>

            <form onSubmit={handleAddContact} className="grid grid-cols-1 sm:grid-cols-4 gap-1.5">
              <input
                type="text"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                placeholder="Name"
                className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs"
              />
              <input
                type="tel"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                placeholder="Phone"
                className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs"
              />
              <input
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                placeholder="Email (optional)"
                className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs"
              />
              <button type="submit" className="rounded-xl bg-amber-500 text-slate-950 font-bold text-xs py-1.5 cursor-pointer">
                Check & Add
              </button>
            </form>

            {savedContacts.length > 0 && (
              <button
                type="button"
                disabled={matchingBusy}
                onClick={() => runContactSync(savedContacts)}
                className="text-[11px] font-bold text-blue-600 cursor-pointer"
              >
                {matchingBusy ? 'Checking app users...' : `Refresh Contact Matches (${savedContacts.length})`}
              </button>
            )}

            <div className="space-y-1.5">
              {(contactMatches.length > 0
                ? contactMatches
                : savedContacts.map((c) => ({ contact: c, matchedMember: null }))
              ).map(({ contact, matchedMember }) =>
                matchedMember ? (
                  <div
                    key={contact.id}
                    className="flex items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2"
                  >
                    <div>
                      <div className="text-xs font-extrabold text-emerald-950">{contact.name}</div>
                      <div className="text-[10px] text-emerald-700">On Sage Connect · Ready for private chat</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={async () => {
                          setError(null);
                          try {
                            await sendPrivateDirectMessage(
                              currentMember.id,
                              currentMember.fullName,
                              matchedMember.id,
                              { text: `Hi ${matchedMember.fullName}!` }
                            );
                            onOpenPrivateChat(matchedMember.id);
                          } catch (err: unknown) {
                            setError(
                              err instanceof Error ? err.message : 'Unable to send message right now.'
                            );
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold cursor-pointer"
                      >
                        Send Hi
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenPrivateChat(matchedMember.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-blue-600 text-white text-[11px] font-bold cursor-pointer"
                      >
                        Chat
                      </button>
                      {onStartCall && (
                        <button
                          type="button"
                          onClick={() => onStartCall(matchedMember, 'video')}
                          aria-label={`Video call ${matchedMember.fullName}`}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-[11px] font-bold cursor-pointer"
                          title="Video Call"
                        >
                          <i className="fa-solid fa-video" />
                        </button>
                      )}
                      {onDeleteContact && (
                        <button
                          type="button"
                          onClick={() => onDeleteContact(contact.id)}
                          aria-label={`Delete contact ${contact.name}`}
                          className="px-2 py-1.5 rounded-lg bg-white border border-rose-200 text-rose-600 text-[11px] font-bold cursor-pointer"
                          title="Remove Contact"
                        >
                          <i className="fa-solid fa-trash" />
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div
                    key={contact.id}
                    className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 truncate">{contact.name}</div>
                      <div className="text-[10px] text-slate-500 truncate">{contact.phone || contact.email} · Tap to invite via SMS</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <a
                        href={buildSmsInviteHref(contact.phone, contact.name, company.name)}
                        className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[10px] font-bold"
                      >
                        Invite SMS
                      </a>
                      {onDeleteContact && (
                        <button
                          type="button"
                          onClick={() => onDeleteContact(contact.id)}
                          className="px-2 py-1 rounded-lg bg-rose-50 text-rose-600 text-[10px] font-bold cursor-pointer"
                          title="Remove Contact"
                        >
                          <i className="fa-solid fa-trash" />
                        </button>
                      )}
                    </div>
                  </div>
                )
              )}
            </div>
          </div>

          {/* Moderator Report Queue */}
          {canModerate && reports.length > 0 && (
            <div className="bg-white border border-red-200 rounded-2xl p-3 space-y-2">
              <div className="text-xs font-extrabold text-red-700">
                Reported Messages ({reports.filter((r) => r.status === 'open').length} open)
              </div>
              {reports.map((r) => (
                <div key={r.id} className="text-xs bg-red-50/60 border border-red-100 rounded-xl p-2 flex justify-between items-center gap-2">
                  <div>
                    <div className="font-bold text-slate-900">{r.excerpt}</div>
                    <div className="text-[10px] text-slate-500">
                      Reported by {r.reporterName} · {r.status}
                    </div>
                  </div>
                  {r.status === 'open' && (
                    <button
                      type="button"
                      onClick={async () => {
                        await resolveReportInFirestore(company.id, r.id);
                        await onRefresh();
                      }}
                      className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[10px] font-bold cursor-pointer"
                    >
                      Resolve
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
