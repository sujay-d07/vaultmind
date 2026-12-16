import { encodeAbiParameters, keccak256, type Address, type Hex } from "viem";

/** Same formula as AgentVault.computeFingerprint: keccak256(abi.encode(origin, wallet, signer)). */
export function computeFingerprint(origin: string, wallet: Address, signer: Address): Hex {
  return keccak256(
    encodeAbiParameters([{ type: "string" }, { type: "address" }, { type: "address" }], [origin, wallet, signer]),
  );
}
