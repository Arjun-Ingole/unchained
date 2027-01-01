import { Component, type ReactNode } from "react";
import { PageHeader, Problem } from "../components/index.ts";

/** Keeps the menu usable when a page breaks. */
export class Boundary extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  override render() {
    if (!this.state.broken) return this.props.children;
    return (
      <>
        <PageHeader title="Something went wrong" />
        <Problem
          error={new Error("This page ran into a problem. Your data is safe.")}
          retry={() => this.setState({ broken: false })}
        />
      </>
    );
  }
}
