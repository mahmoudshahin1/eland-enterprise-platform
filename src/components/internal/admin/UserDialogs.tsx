/** Administration > Users: the Create user and Edit user dialogs. */
import React, { useId, useState } from 'react';
import { Check } from 'lucide-react';
import { Button, Input, FormModal, Select } from '../../ui';
import { CheckField, Failure, InputField, SelectField, StateBadge } from './AdminParts';
import { CREATE_USER_FIELD_LABEL, roleOptionLabel, type SafeRole, type SafeUser } from './adminTypes';
import { UserRolesList } from './UserRolesList';

const EMPTY_USER = {
  fullName: '',
  email: '',
  username: '',
  password: '',
  department: '',
  jobTitle: '',
  mobile: '',
  employeeNumber: '',
  customerId: '',
  userType: 'internal',
  roleCodes: ['REPORT_VIEWER'],
};
type NewUser = typeof EMPTY_USER;

const Group: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-3 border-t border-line pt-4 first:border-t-0 first:pt-0">
      <h3 id={id} className="eq-h2">
        {title}
      </h3>
      {children}
    </section>
  );
};
const GRID = 'grid grid-cols-1 gap-3 sm:grid-cols-2';

interface DialogProps {
  roles: SafeRole[];
  /** The page's last refusal; the dialog shows it after its own save was refused. */
  error: string | null;
  busy: boolean;
  onClose: () => void;
}

export const CreateUserDialog: React.FC<DialogProps & { onCreate: (form: NewUser) => Promise<boolean> }> = ({ roles, error, busy, onClose, onCreate }) => {
  const [form, setForm] = useState<NewUser>(EMPTY_USER);
  const [refused, setRefused] = useState(false);
  // The label stands around its field here: the walkthrough scripts look for the field inside the label.
  const field = (key: keyof typeof CREATE_USER_FIELD_LABEL) => (
    <label key={key} className="eq-label">
      {CREATE_USER_FIELD_LABEL[key]}
      <Input type={key === 'password' ? 'password' : 'text'} autoComplete={key === 'password' ? 'new-password' : 'off'} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );
  return (
    <FormModal
      open
      onClose={onClose}
      title="Create user"
      widthClassName="max-w-3xl"
      footer={
        <Button leadingIcon={Check} disabled={busy} onClick={() => void onCreate(form).then((ok) => setRefused(!ok))}>
          Create user
        </Button>
      }
    >
      {refused && <Failure message={error} />}
      <Group title="Person">
        <div className={GRID}>{(['fullName', 'email', 'mobile', 'department', 'jobTitle', 'employeeNumber'] as const).map(field)}</div>
      </Group>
      <Group title="Sign-in and access">
        <div className={GRID}>
          {(['username', 'password'] as const).map(field)}
          <label className="eq-label">
            Type
            <Select value={form.userType} onChange={(e) => setForm({ ...form, userType: e.target.value })}>
              <option value="internal">Internal (staff)</option>
              <option value="customer">Customer</option>
            </Select>
          </label>
          <label className="eq-label">
            Role
            <Select value={form.roleCodes[0]} onChange={(e) => setForm({ ...form, roleCodes: [e.target.value] })}>
              {roles.map((r) => (
                <option key={r.code} value={r.code}>{roleOptionLabel(r)}</option>
              ))}
            </Select>
          </label>
          {field('customerId')}
        </div>
      </Group>
    </FormModal>
  );
};

export const EditUserDialog: React.FC<
  DialogProps & {
    user: SafeUser;
    users: SafeUser[];
    onSave: (payload: Record<string, unknown>, roleCode?: string) => Promise<boolean>;
    onRemoveRole: (roleCode: string) => Promise<void>;
  }
> = ({ user, users, roles, error, busy, onClose, onSave, onRemoveRole }) => {
  const [fullName, setFullName] = useState(user.fullName);
  const [department, setDepartment] = useState(user.department || '');
  const [section, setSection] = useState(user.section || '');
  const [company, setCompany] = useState(user.company || '');
  const [reportToUserId, setReportToUserId] = useState(user.reportToUserId || '');
  const [isDeptHead, setIsDeptHead] = useState(Boolean(user.isTechnicalOfficeDepartmentHead));
  const [isHeadOfSales, setIsHeadOfSales] = useState(Boolean(user.isHeadOfSales));
  const [isSectionHead, setIsSectionHead] = useState(Boolean(user.isTechnicalOfficeSectionHead));
  const [customerId, setCustomerId] = useState(user.customerId || '');
  const [roleCode, setRoleCode] = useState(user.roles?.[0] || '');
  const [refused, setRefused] = useState(false);

  const save = () =>
    void onSave(
      {
        fullName,
        department,
        section: section || null,
        company: company || null,
        reportToUserId: reportToUserId || null,
        isTechnicalOfficeDepartmentHead: isDeptHead,
        isHeadOfSales,
        isTechnicalOfficeSectionHead: isSectionHead,
        customerId: customerId || null,
      },
      roleCode
    ).then((ok) => setRefused(!ok));

  return (
    <FormModal
      open
      onClose={onClose}
      title={`Edit ${user.fullName}`}
      widthClassName="max-w-3xl"
      footer={
        <Button leadingIcon={Check} disabled={busy} onClick={save}>
          Save
        </Button>
      }
    >
      <p className="flex flex-wrap items-center gap-2 text-[14px] text-muted">
        <span className="break-all">{user.email}</span>
        <StateBadge state={user.status} />
      </p>
      {refused && <Failure message={error} />}
      <Group title="Person">
        <div className={GRID}>
          <InputField label="Full name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
          <InputField label="Department" value={department} onChange={(e) => setDepartment(e.target.value)} />
          <InputField label="Section" value={section} onChange={(e) => setSection(e.target.value)} />
          <InputField label="Company" value={company} onChange={(e) => setCompany(e.target.value)} />
          <SelectField label="Reports to" value={reportToUserId} onChange={(e) => setReportToUserId(e.target.value)}>
            <option value="">None</option>
            {users
              .filter((candidate) => candidate.id !== user.id)
              .map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.fullName} ({candidate.department || 'No dept'})
                </option>
              ))}
          </SelectField>
          <InputField label="Customer id" value={customerId} onChange={(e) => setCustomerId(e.target.value)} />
        </div>
      </Group>
      <Group title="Position">
        <div className="space-y-2.5">
          <CheckField checked={isDeptHead} onChange={(e) => setIsDeptHead(e.target.checked)}>
            Technical Office Department Head (director access)
          </CheckField>
          <CheckField checked={isHeadOfSales} onChange={(e) => setIsHeadOfSales(e.target.checked)}>
            Head of Sales (sees every region's Sales dashboard)
          </CheckField>
          <CheckField checked={isSectionHead} onChange={(e) => setIsSectionHead(e.target.checked)} data-testid="section-head-checkbox">
            Technical Office Section Head (assigns quotations and decides new cables, for the own team only; set the team in Organization)
          </CheckField>
        </div>
      </Group>
      <Group title="Access">
        <UserRolesList roles={user.roles || []} onRemove={onRemoveRole} />
        <SelectField label="Role" hint="Save adds this role if the user does not hold it yet." value={roleCode} onChange={(e) => setRoleCode(e.target.value)} wrapClassName="sm:max-w-sm">
          {roles.map((r) => (
            <option key={r.code} value={r.code}>{roleOptionLabel(r)}</option>
          ))}
        </SelectField>
      </Group>
    </FormModal>
  );
};
