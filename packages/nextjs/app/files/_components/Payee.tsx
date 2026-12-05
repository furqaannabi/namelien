import { EnsName, HederaId } from "~~/components/namelien/Marks";
import { isEnsName } from "~~/services/namelien/paymentRecord";

/** Who a file pays: an ENS name (paid through its payment record) or a Hedera account. */
export function Payee({ value }: { value: string }) {
  return isEnsName(value) ? (
    <span className="text-[14px]">
      <EnsName name={value} />
    </span>
  ) : (
    <span className="text-[13px]">
      <HederaId>{value}</HederaId>
    </span>
  );
}
