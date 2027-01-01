import { useEffect } from "react";
import { PageHeader, SkeletonRows } from "../../components/index.ts";
import { go, useUrl } from "../../lib/router.ts";
import type { Resource } from "../../lib/types.ts";
import { viewPath } from "../views/address.ts";
import { useViews } from "../views/use-views.ts";
import { ResourceList } from "./resource-list.tsx";

interface Props {
  resource: Resource;
  id?: string | undefined;
}

/** A list without anything in its address opens with the view this person chose for that. */
export function ResourcePage(props: Props) {
  const views = useViews();
  const { search } = useUrl();
  const plain = !props.id && !search;
  const first = views.data?.find((v) => v.resource === props.resource.name && v.first);
  const to = plain && first ? viewPath(first) : null;
  useEffect(() => {
    if (to) go(to, true);
  }, [to]);
  if (to || (plain && views.isPending)) {
    return (
      <>
        <PageHeader title={props.resource.label} />
        <SkeletonRows />
      </>
    );
  }
  return <ResourceList {...props} />;
}
