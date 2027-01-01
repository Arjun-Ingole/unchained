/// <reference path="./virtual.d.ts" />
import { customPages } from "unchained:pages";
import {
  Component,
  type ComponentType,
  createContext,
  lazy,
  type ReactNode,
  Suspense,
  useContext,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { PageHeader, Problem, SkeletonRows } from "../../components/index.ts";

const loaded = new Map<string, ComponentType>();
/** Created once per page: a new lazy component on each render would start over every time. */
function pageFor(name: string): ComponentType | undefined {
  const load = Object.hasOwn(customPages, name) ? customPages[name] : undefined;
  if (load && !loaded.has(name)) loaded.set(name, lazy(load));
  return loaded.get(name);
}

/** Keeps a mistake in one custom page from taking the whole app down. */
class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  override render() {
    if (!this.state.failed) return this.props.children;
    const retry = () => this.setState({ failed: false });
    return <Problem error={new Error("This page stopped working.")} retry={retry} />;
  }
}

const Actions = createContext<HTMLElement | null>(null);

/** Puts a page's buttons in the bar at the top, next to its title. */
export const PageActions = ({ children }: { children: ReactNode }) => {
  const place = useContext(Actions);
  return place && createPortal(children, place);
};

/** Shows one of the app's own pages under a header with its title. */
export function CustomPage({ name, title }: { name: string; title: string }) {
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const Page = pageFor(name);
  return (
    <>
      <PageHeader title={title} actions={<div ref={setActions} className="flex gap-2" />} />
      <Actions value={actions}>
        <Boundary key={name}>
          <Suspense fallback={<SkeletonRows />}>
            {Page ? <Page /> : <Problem error={new Error("This page doesn't exist.")} />}
          </Suspense>
        </Boundary>
      </Actions>
    </>
  );
}
