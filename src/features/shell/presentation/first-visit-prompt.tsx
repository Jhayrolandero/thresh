import { LogoMark } from "./logo-mark";
import { WatchAddressForm } from "./watch-address-form";

export function FirstVisitPrompt() {
  return (
    <div className="m-auto flex w-full max-w-[680px] flex-col gap-[22px] pt-10">
      <div className="flex flex-col items-center gap-3.5 text-center">
        <span className="grid size-11 place-items-center rounded-[7px] bg-primary">
          <LogoMark size={24} />
        </span>
        <h1 className="text-[34px] font-bold tracking-[-0.02em]">Which treasury should I watch?</h1>
        <p className="text-[15px] text-muted-foreground">
          Paste a Squads vault or any Solana address.
        </p>
      </div>
      <WatchAddressForm />
    </div>
  );
}
