import { NamelienLogo } from "~~/components/namelien/Marks";
import { NamelienLoader } from "~~/components/namelien/NamelienLoader";
import { namelienMono, namelienSans } from "~~/components/namelien/fonts";

export default function Loading() {
  return (
    <div className={`${namelienSans.className} ${namelienMono.variable} min-h-screen bg-white text-[#0E0E0E]`}>
      <div className="max-w-[1120px] mx-auto px-5 sm:px-10">
        <div className="py-7 border-b border-[#E6E6E6]">
          <NamelienLogo />
        </div>
        <NamelienLoader />
      </div>
    </div>
  );
}
