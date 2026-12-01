import { getUserById } from "@/app/utils/users";
import { SiteHeader } from "@/app/components/Header";
import { notFound } from "next/navigation";
import UserDetail from "@/app/users/[id]/UserDetail";
import { requireAdminPage } from "@/app/utils/auth";
import { watchedMinutes } from "@/app/utils/accounts/watchTime";
import { getSharedIps } from "@/app/utils/orders/duplicates";

export default async function UserDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAdminPage();
  const resolvedParams = await params;
  const id = resolvedParams.id;

  if (isNaN(parseInt(id))) {
    notFound();
  }

  const user = await getUserById(parseInt(id));

  if (!user) {
    notFound();
  }

  const [sharedIps, watched] = await Promise.all([
    getSharedIps(user.id),
    watchedMinutes(user.id).catch(() => null),
  ]);

  return (
    <div className="p-6">
      <SiteHeader title={`Usuario: ${user.username}`} />
      <UserDetail user={user} sharedIps={sharedIps} watched={watched} />
    </div>
  );
}
