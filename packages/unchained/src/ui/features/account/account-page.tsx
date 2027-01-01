import { Avatar, PageBody, PageHeader } from "../../components/index.ts";
import type { Me } from "../../lib/types.ts";
import { Sessions } from "./sessions.tsx";
import { TwoFactor } from "./two-factor.tsx";

export const AccountPage = ({ me }: { me: Me }) => (
  <>
    <PageHeader title="Your account" />
    <PageBody width="text">
      <div className="mb-8 flex items-center gap-3">
        <Avatar name={me.user.name} size="lg" />
        <div className="min-w-0">
          <p className="truncate text-title font-semibold">{me.user.name}</p>
          <p className="truncate text-ink-3">{me.user.email}</p>
        </div>
      </div>
      <div className="space-y-9">
        <TwoFactor />
        <Sessions />
      </div>
    </PageBody>
  </>
);
