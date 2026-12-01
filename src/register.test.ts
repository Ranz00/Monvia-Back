import { describe, it, expect, vi, beforeEach } from "vitest";
import { registerUser } from "./register.js";

const { mockQuery, mockRelease, mockConnect } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockRelease: vi.fn(),
  mockConnect: vi.fn(),
}));

vi.mock("pg", () => {
  class MockPool {
    connect = mockConnect;
  }
  return {
    Pool: MockPool,
    default: { Pool: MockPool },
  };
});

describe("registerUser (MonVia)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConnect.mockResolvedValue({
      query: mockQuery,
      release: mockRelease,
    });
  });

  it("registra un viajero, crea su wallet, saldos iniciales y asiento inicial en transacción", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({
        rows: [
          {
            id: 1,
            name: "Lucia Viajera",
            email: "lucia.viajera@example.com",
          },
        ],
      }) // INSERT users
      .mockResolvedValueOnce({ rows: [{ id: 101 }] }) // INSERT wallets
      .mockResolvedValueOnce({ rows: [] }) // INSERT balances (USD, BTC, GBP, EUR)
      .mockResolvedValueOnce({ rows: [] }) // INSERT transactions / ledger_entries
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await registerUser({
      name: "Lucia Viajera",
      email: "lucia.viajera@example.com",
      password: "password123",
    });

    expect(result).toEqual({
      userId: 1,
      name: "Lucia Viajera",
      email: "lucia.viajera@example.com",
      walletId: 101,
    });
    expect(mockQuery).toHaveBeenCalledWith("BEGIN");
    expect(mockQuery).toHaveBeenCalledWith("COMMIT");
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it("ejecuta ROLLBACK y libera el cliente si falla alguna consulta SQL", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockRejectedValueOnce(new Error("Error de inserción en base de datos"));

    await expect(
      registerUser({
        name: "Lucia Viajera",
        email: "lucia.viajera@example.com",
        password: "password123",
      })
    ).rejects.toThrow("Error de inserción en base de datos");

    expect(mockQuery).toHaveBeenCalledWith("ROLLBACK");
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });
});