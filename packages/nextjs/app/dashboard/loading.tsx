import { NamelienLoader } from "~~/components/namelien/NamelienLoader";

// Shown under the dashboard header while a screen reads ENS, the mirror node and the loan book.
export default function Loading() {
  return <NamelienLoader label="Reading ENS and the loan book" />;
}
