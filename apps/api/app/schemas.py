from pydantic import BaseModel, ConfigDict, Field, field_validator


class CreatePortfolioRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=2, max_length=80)
    base_currency: str = Field(pattern=r"^[A-Z]{3}$")


class CreateEntryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: str = Field(pattern=r"^(deposit|purchase|sale|fee)$")
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    amount: str | None = Field(default=None, max_length=40)
    instrument: str | None = Field(default=None, pattern=r"^[A-Z0-9.-]{1,32}$")
    quantity: str | None = Field(default=None, max_length=40)
    unit_price: str | None = Field(default=None, max_length=40)
    fees: str = Field(default="0", max_length=40)
    effective_at: str | None = None

    @field_validator("amount", "quantity", "unit_price", "fees", mode="before")
    @classmethod
    def decimal_fields_are_strings(cls, value):
        if value is not None and not isinstance(value, str):
            raise ValueError("Decimal values must be JSON strings")
        return value


class CreateReconciliationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    statement_balance: str = Field(max_length=40)
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    as_of: str | None = None
    tolerance: str = Field(default="0.01", max_length=40)

    @field_validator("statement_balance", "tolerance", mode="before")
    @classmethod
    def decimal_fields_are_strings(cls, value):
        if not isinstance(value, str):
            raise ValueError("Decimal values must be JSON strings")
        return value


class ConfirmImportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    file_hash: str = Field(pattern=r"^[a-f0-9]{64}$")
    mapping_version: str = Field(min_length=1, max_length=80)
    mapping_hash: str = Field(pattern=r"^[a-f0-9]{64}$")
    base_version: int = Field(ge=1)
