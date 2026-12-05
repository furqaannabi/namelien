import { NamelienLogo } from "~~/components/namelien/Marks";
import { NamelienLoader } from "~~/components/namelien/NamelienLoader";
import { namelienMono, namelienSans } from "~~/components/namelien/fonts";

export default function Loading() {
  return (
    <div className={`${namelienSans.className} ${namelienMono.variable} min-h-screen bg-nl-bg text-nl-ink`}>
      <div className="max-w-[1120px] mx-auto px-5 sm:px-10">
        <div className="py-7 border-b border-nl-rule">
          <NamelienLogo />
        </div>
        <NamelienLoader />
      </div>
    </div>
  );
}
